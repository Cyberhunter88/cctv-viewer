package viewer

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

type App struct {
	live            *liveService
	cfg             Config
	cfgMu           sync.RWMutex
	authMu          sync.RWMutex
	settingsMu      sync.Mutex
	envCfg          Config
	settingsVersion int
	overrides       map[string]json.RawMessage
	pending         *oidcPending
	testOIDC        bool
	confirmOIDC     func(Session) error
	db              *Store
	root            *os.Root
	ctx             context.Context
	cancel          context.CancelFunc
	work            sync.WaitGroup
	index           indexer
	limits          limiter
	dummyHash       string
	verifier        *oidc.IDTokenVerifier
	provider        *oidc.Provider
	oauth           oauth2.Config
	mediaMu         sync.Mutex
	streams         map[string]*stream
	encoderActive   int
	metrics         counters
	notifyStates    map[string]notifyState
	notifyLoaded    bool
	notifySaved     string
	// measureDisk is diskUsage; tests replace it to fill a disk.
	measureDisk func(root *os.Root, folder string) (device, free, total uint64, err error)
	cacheMu     sync.Mutex
	// cacheSize and cacheMeasured remember the last cache walk. Guarded by cacheMu.
	cacheSize     int64
	cacheMeasured time.Time
	// usageMu serializes stream size measurements and guards stream.sizes.
	usageMu         sync.Mutex
	thumbSlots      chan struct{}
	assets          fs.FS
	hardwareBlocked atomic.Int64
	// hardwareDecodeBlocked maps a source codec to the Unix time until which the GPU is not
	// asked to decode it, after its hardware decoder refused the codec.
	hardwareDecodeBlocked sync.Map
	assetOnce             sync.Once
	assetCache            map[string]staticAsset
}

func New(ctx context.Context, cfg Config, assets fs.FS) (*App, error) {
	cfg = viewerDefaults(cfg)
	for _, bin := range []string{"ffprobe", "ffmpeg"} {
		if _, e := exec.LookPath(bin); e != nil {
			return nil, e
		}
	}
	root, e := os.OpenRoot(cfg.RecordingsDir)
	if e != nil {
		return nil, e
	}
	db, e := OpenStore(cfg.DataDir)
	if e != nil {
		root.Close()
		return nil, e
	}
	ctx, cancel := context.WithCancel(ctx)
	a := &App{cfg: cfg, db: db, root: root, ctx: ctx, cancel: cancel, index: indexer{last: map[string]time.Time{}, status: ScanStatus{Warnings: []string{}}}, limits: limiter{entries: map[string]attempt{}, active: make(chan struct{}, 2)}, streams: map[string]*stream{}, thumbSlots: make(chan struct{}, 2), assets: assets, measureDisk: diskUsage}
	a.envCfg = cfg
	a.overrides = map[string]json.RawMessage{}
	if e = a.loadSettings(); e != nil {
		a.Close()
		return nil, e
	}
	a.index.scheduled = a.config().AutoScan
	a.dummyHash, _ = HashPassword(token())
	if e = os.MkdirAll(path.Join(cfg.DataDir, "cache"), 0700); e != nil {
		a.Close()
		return nil, e
	}
	// Old HLS jobs cannot survive process restart.
	entries, _ := os.ReadDir(path.Join(cfg.DataDir, "cache"))
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "hls-") || strings.HasPrefix(entry.Name(), "export-") || strings.HasPrefix(entry.Name(), "live-runtime-") {
			os.RemoveAll(path.Join(cfg.DataDir, "cache", entry.Name()))
		}
	}
	if e = a.initOIDC(ctx); e != nil {
		a.Close()
		return nil, e
	}
	if e = a.reconcileOIDCSessions(); e != nil {
		a.Close()
		return nil, e
	}
	if e = a.restoreScans(); e != nil {
		a.Close()
		return nil, e
	}
	a.work.Add(1)
	go a.background()
	a.work.Add(1)
	go a.recheckOIDCSessions()
	a.work.Add(1)
	go a.watchNotifications()
	a.live = newLiveService(a)
	return a, nil
}
func (a *App) Close() {
	a.cancel()
	if a.live != nil {
		a.live.close()
	}
	a.mediaMu.Lock()
	for _, s := range a.streams {
		s.cancel()
	}
	a.mediaMu.Unlock()
	a.work.Wait()
	a.root.Close()
	a.db.Close()
}
func (a *App) background() {
	defer a.work.Done()
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	var lastSchedule, lastCleanup, lastCache time.Time
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-ticker.C:
			if time.Since(lastCleanup) >= 30*time.Second {
				a.db.Cleanup(a.ctx)
				lastCleanup = time.Now()
			}
			a.pruneStreams()
			a.enforceStreamBudget()
			// Streams fill the cache quickly; previews are pruned when they are created.
			cacheInterval := time.Minute
			a.mediaMu.Lock()
			if len(a.streams) > 0 {
				cacheInterval = 2 * time.Second
			}
			a.mediaMu.Unlock()
			if time.Since(lastCache) >= cacheInterval {
				a.maintainCache(0)
				lastCache = time.Now()
			}
			if time.Since(lastSchedule) >= 10*time.Second {
				a.runScheduledScan()
				lastSchedule = time.Now()
			}
		}
	}
}
func jsonOut(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// jsonListMinimum is the size from which a list is worth compressing.
const jsonListMinimum = 4 << 10

// jsonList answers like jsonOut but compresses large lists. Only use it for answers
// without secrets, because the compressed size reveals repetitions in the content.
func jsonList(w http.ResponseWriter, r *http.Request, status int, v any) {
	body, e := json.Marshal(v)
	if e != nil {
		fail(w, 500, "Interner Fehler")
		return
	}
	header := w.Header()
	header.Set("Content-Type", "application/json; charset=utf-8")
	header.Add("Vary", "Accept-Encoding")
	if len(body) < jsonListMinimum || !acceptsGzip(r.Header.Get("Accept-Encoding")) {
		w.WriteHeader(status)
		w.Write(append(body, '\n'))
		return
	}
	header.Set("Content-Encoding", "gzip")
	w.WriteHeader(status)
	packed, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
	packed.Write(body)
	packed.Close()
}
func fail(w http.ResponseWriter, status int, message string) {
	jsonOut(w, status, map[string]string{"error": message})
}
func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if e := a.db.PingContext(r.Context()); e != nil {
			fail(w, 503, "Nicht bereit")
			return
		}
		jsonOut(w, 200, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /auth/methods", func(w http.ResponseWriter, r *http.Request) {
		jsonOut(w, 200, map[string]bool{"local": a.config().LocalAdmin, "oidc": a.oidcEnabled()})
	})
	mux.HandleFunc("POST /auth/local", a.localLogin)
	mux.HandleFunc("GET /auth/oidc", a.oidcStart)
	mux.HandleFunc("GET /auth/oidc/callback", func(w http.ResponseWriter, r *http.Request) {
		if cookie, e := r.Cookie("ctv_oidc_test"); e == nil && r.URL.Query().Get("state") != "" && cookie.Value == r.URL.Query().Get("state") {
			a.protect(true, a.finishOIDCTest)(w, r)
			return
		}
		a.oidcCallback(w, r)
	})
	mux.HandleFunc("GET /api/session", a.protect(false, func(w http.ResponseWriter, r *http.Request) {
		s := r.Context().Value(sessionKey).(Session)
		jsonOut(w, 200, map[string]any{"name": s.Name, "role": s.Role, "csrf": s.CSRF, "kind": s.Kind, "preferenceKey": preferenceOwner(s)})
	}))
	mux.HandleFunc("GET /api/preferences", a.protect(false, a.preferences))
	mux.HandleFunc("PATCH /api/preferences", a.protect(false, a.preferences))
	mux.HandleFunc("POST /api/logout", a.protect(false, a.logout))
	mux.HandleFunc("GET /api/cameras", a.protect(false, a.listCameras))
	mux.HandleFunc("POST /api/cameras", a.protect(true, a.audit("camera.save", a.saveCamera)))
	mux.HandleFunc("POST /api/cameras/batch", a.protect(true, a.audit("camera.batch", a.saveCameraBatch)))
	mux.HandleFunc("POST /api/cameras/preview", a.protect(true, a.preview))
	mux.HandleFunc("DELETE /api/cameras/{id}", a.protect(true, a.audit("camera.delete", a.deleteCamera)))
	a.registerManagement(mux)
	a.registerLive(mux)
	mux.HandleFunc("GET /api/cameras/folders", a.protect(true, a.cameraFolders))
	a.registerViewerRoutes(mux)
	mux.HandleFunc("GET /api/day", a.protect(false, a.day))
	mux.HandleFunc("GET /api/scan", a.protect(false, a.visibleScanStatus))

	mux.HandleFunc("GET /api/recordings/{id}/file", a.protect(false, a.file))
	mux.HandleFunc("GET /api/recordings/{id}/thumbnail", a.protect(false, a.thumbnail))
	mux.HandleFunc("POST /api/streams", a.protect(false, a.createStream))
	mux.HandleFunc("DELETE /api/streams/{id}", a.protect(false, a.deleteStream))
	mux.HandleFunc("GET /api/streams/{id}/{file}", a.protect(false, a.streamFile))
	mux.HandleFunc("GET /", a.serveAsset)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		if !a.config().DevHTTP {
			w.Header().Set("Strict-Transport-Security", "max-age=31536000")
		}
		defer func() {
			if e := recover(); e != nil {
				slog.Error("HTTP-Anfrage fehlgeschlagen", "panic", fmt.Sprint(e))
				fail(w, 500, "Interner Fehler")
			}
		}()
		// Removed endpoints answer 404 for every method. Without this list the mux
		// would answer other methods than GET with 405 and reveal the old routes.
		for _, retired := range []string{"/api/bookmarks", "/api/exports", "/api/calendar", "/api/recorded-day", "/api/camera-status"} {
			if r.URL.Path == retired || strings.HasPrefix(r.URL.Path, retired+"/") {
				http.NotFound(w, r)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (a *App) day(w http.ResponseWriter, r *http.Request) {
	date := r.URL.Query().Get("date")
	from, to, e := dayBounds(date)
	if e != nil {
		fail(w, 400, e.Error())
		return
	}
	cams, e := a.db.CamerasContext(r.Context())
	if e != nil {
		fail(w, 500, "Index nicht lesbar")
		return
	}
	access, e := a.sessionCameras(r)
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	cams = access.filter(cams)
	out, e := a.db.DayRecordings(r.Context(), cams, float64(from.Unix()), float64(to.Unix()))
	if e != nil {
		fail(w, 500, "Index nicht lesbar")
		return
	}
	if r.URL.Query().Get("refresh") != "1" {
		a.startDayScan(date, cams)
	}
	jsonList(w, r, 200, map[string]any{"recordings": out, "from": from.Unix(), "to": to.Unix(), "scan": access.scan(a.scanStatus())})
}
