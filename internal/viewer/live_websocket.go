package viewer

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

func (a *App) liveWebSocket(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != a.config().BaseURL {
		fail(w, 403, "Ungültiger Ursprung")
		return
	}
	id := r.PathValue("id")
	access, e := a.sessionCameras(r)
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	if _, e := a.db.Camera(id); e != nil || !access.allows(id) {
		fail(w, 404, "Kamera nicht gefunden")
		return
	}
	view, quality, mode := r.URL.Query().Get("view"), r.URL.Query().Get("quality"), r.URL.Query().Get("mode")
	if view == "" {
		view = "wide"
	}
	if quality == "" {
		quality = "fast"
	}
	if mode != "webrtc" && mode != "mse" || mode == "webrtc" && !webrtcAvailable() {
		fail(w, 400, "Ungültige Übertragung")
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	key := token()
	s := a.live
	s.mu.Lock()
	if len(s.clients) >= 128 {
		s.mu.Unlock()
		fail(w, 429, "Zu viele Liveverbindungen")
		return
	}
	s.clients[key] = liveConnection{id, cancel}
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.clients, key); s.mu.Unlock() }()
	name, e := s.ensureSource(ctx, id, view, quality, mode == "webrtc")
	if e != nil {
		fail(w, 503, "Livequelle nicht verfügbar")
		return
	}
	releaseSource := s.useSource(id, view, quality)
	defer releaseSource()
	s.mu.Lock()
	api := s.api
	s.mu.Unlock()
	headers := http.Header{}
	headers.Set("Authorization", "Basic "+basicAuth("viewer", s.secret))
	upstream, _, e := websocket.Dial(ctx, strings.Replace(api, "http://", "ws://", 1)+"/api/ws?src="+url.QueryEscape(name), &websocket.DialOptions{HTTPHeader: headers})
	if e != nil {
		fail(w, 503, "Livequelle nicht verfügbar")
		return
	}
	defer upstream.CloseNow()
	upstream.SetReadLimit(4 << 20)
	// Origin is checked against the configured external URL above, including behind proxies.
	downstream, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if e != nil {
		return
	}
	defer downstream.CloseNow()
	downstream.SetReadLimit(65536)
	go func() {
		ticker := time.NewTicker(liveSessionCheck)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				// A withdrawn camera right ends the stream like an ended session.
				s, err := a.session(r)
				if err == nil {
					access, err = a.cameraAccess(ctx, s)
				}
				if err != nil || !access.allows(id) {
					cancel()
					return
				}
			}
		}
	}()
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		defer cancel()
		for {
			kind, b, err := upstream.Read(ctx)
			if err != nil {
				return
			}
			if kind == websocket.MessageText {
				var msg struct {
					Type string `json:"type"`
				}
				if json.Unmarshal(b, &msg) != nil {
					return
				}
				switch msg.Type {
				case "mse", "webrtc/answer", "webrtc/candidate":
				default:
					b = []byte(`{"type":"error","value":"Livequelle oder Codec nicht verfügbar"}`)
				}
			}
			if downstream.Write(ctx, kind, b) != nil {
				return
			}
		}
	}()
	go func() {
		defer wg.Done()
		defer cancel()
		for {
			kind, b, err := downstream.Read(ctx)
			if err != nil {
				return
			}
			if kind != websocket.MessageText {
				return
			}
			var msg struct {
				Type  string `json:"type"`
				Value string `json:"value"`
			}
			if json.Unmarshal(b, &msg) != nil {
				return
			}
			if mode == "mse" && msg.Type != "mse" || mode == "webrtc" && msg.Type != "webrtc/offer" && msg.Type != "webrtc/candidate" {
				return
			}
			if upstream.Write(ctx, kind, b) != nil {
				return
			}
		}
	}()
	wg.Wait()
}
