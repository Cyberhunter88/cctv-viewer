package viewer

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"
)

// recordingStats returns the cached statistics per camera. While a scan adds
// recordings they are refreshed every few seconds; otherwise only a change of the
// index or the safety interval recounts.
func (a *App) recordingStats(ctx context.Context) (map[string]RecordingStats, error) {
	maxAge := 5 * time.Minute
	if a.scanStatus().Running {
		maxAge = 5 * time.Second
	}
	return a.db.CameraRecordingStats(ctx, maxAge)
}

// cameraStatus adds index statistics, source state and warnings to the cameras.
func (a *App) cameraStatus(ctx context.Context, cams []Camera) error {
	videos, e := a.recordingStats(ctx)
	if e != nil {
		return e
	}
	scans := make(map[string]int64, len(cams))
	rows, e := a.db.reader().QueryContext(ctx, `SELECT camera_id,success FROM camera_scans`)
	if e != nil {
		return e
	}
	for rows.Next() {
		var id string
		var success int64
		if e = rows.Scan(&id, &success); e != nil {
			rows.Close()
			return e
		}
		scans[id] = success
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return e
	}
	// Source folders often live on network shares; checking them one after the
	// other would add up their latencies.
	var checks sync.WaitGroup
	slots := make(chan struct{}, 8)
	for i := range cams {
		cams[i].LastScan = scans[cams[i].ID]
		cams[i].LastRecording = videos[cams[i].ID].LastRecording
		cams[i].IndexedVideos = videos[cams[i].ID].Videos
		checks.Add(1)
		slots <- struct{}{}
		go func(c *Camera) {
			defer checks.Done()
			defer func() { <-slots }()
			c.SourceStatus = "online"
			if st, e := a.root.Stat(c.Folder); e != nil || !st.IsDir() {
				c.SourceStatus = "offline"
			}
		}(&cams[i])
	}
	checks.Wait()
	return a.markAlerts(ctx, cams, time.Now())
}

// listCameras answers the camera list with index statistics and source state.
func (a *App) listCameras(w http.ResponseWriter, r *http.Request) {
	cams, e := a.db.CamerasContext(r.Context())
	if e != nil {
		fail(w, 500, "Kameras nicht lesbar")
		return
	}
	access, e := a.sessionCameras(r)
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	cams = access.filter(cams)
	if e = a.cameraStatus(r.Context(), cams); e != nil {
		fail(w, 500, "Kamerastatus nicht lesbar")
		return
	}
	if r.Context().Value(sessionKey).(Session).Role != "admin" {
		for i := range cams {
			cams[i].Folder = ""
			cams[i].Pattern = ""
		}
	}
	jsonOut(w, 200, cams)
}
func (a *App) saveCamera(w http.ResponseWriter, r *http.Request) {
	var c Camera
	if !decode(w, r, &c) {
		return
	}
	c.Detection = nil
	if c.ID == "" && c.Format == "" && c.Pattern == "" {
		c.Format = "automatic"
	}
	if e := validateCamera(c, a.root); e != nil {
		fail(w, 400, e.Error())
		return
	}
	if c.ViewMode == "dual" {
		result := detectView(r.Context(), &c, a.root)
		c.Detection = &result
	}
	a.index.mu.Lock()
	defer a.index.mu.Unlock()
	if a.index.status.Running {
		fail(w, 409, "Bitte laufende Indexierung abwarten")
		return
	}
	viewChanged := false
	if c.ID == "" {
		c.ID = token()[:16]
	} else {
		old, e := a.db.Camera(c.ID)
		if e != nil {
			fail(w, 404, "Kamera nicht gefunden")
			return
		}
		viewChanged = old.ViewMode != c.ViewMode
	}
	if e := a.db.SaveCamera(c); e != nil {
		fail(w, 500, "Kamera konnte nicht gespeichert werden")
		return
	}
	if viewChanged {
		a.live.invalidate(c.ID)
	}
	a.index.last = map[string]time.Time{}
	jsonOut(w, 200, c)
}
func (a *App) deleteCamera(w http.ResponseWriter, r *http.Request) {
	a.index.mu.Lock()
	defer a.index.mu.Unlock()
	if a.index.status.Running {
		fail(w, 409, "Bitte Indexierung abwarten")
		return
	}
	if _, e := a.db.ExecContext(r.Context(), `DELETE FROM cameras WHERE id=?`, r.PathValue("id")); e != nil {
		fail(w, 500, "Löschen fehlgeschlagen")
		return
	}
	a.db.RecordingsChanged()
	a.live.invalidate(r.PathValue("id"))
	jsonOut(w, 200, map[string]bool{"ok": true})
}
func (a *App) preview(w http.ResponseWriter, r *http.Request) {
	var c Camera
	if !decode(w, r, &c) {
		return
	}
	c.Detection = nil
	if e := validateCamera(c, a.root); e != nil {
		fail(w, 400, e.Error())
		return
	}
	var detection *ViewDetection
	if c.ViewMode == "dual" {
		result := detectView(r.Context(), &c, a.root)
		detection = &result
	}
	type item struct {
		File  string `json:"file"`
		View  string `json:"view,omitempty"`
		Time  string `json:"time,omitempty"`
		Kind  string `json:"kind"`
		Error string `json:"error,omitempty"`
	}
	out := []item{}
	samples := map[string][]string{"wide": {}, "zoom": {}, "unknown": {}, "": {}}
	count := 0
	stop := errors.New("enough")
	e := fs.WalkDir(a.root.FS(), c.Folder, func(name string, d fs.DirEntry, e error) error {
		if e != nil {
			return e
		}
		count++
		if count > 10000 {
			return stop
		}
		if d.IsDir() || d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if !supportedMedia(name) {
			return nil
		}
		view := recordingView(c, name)
		limit := 3
		if c.ViewMode != "dual" {
			limit = 8
		}
		if len(samples[view]) < limit {
			samples[view] = append(samples[view], name)
		}
		if c.ViewMode == "dual" && len(samples["wide"]) >= 3 && len(samples["zoom"]) >= 3 && len(samples["unknown"]) >= 2 {
			return stop
		}
		if c.ViewMode != "dual" && len(samples[""]) >= 8 {
			return stop
		}
		return nil
	})
	if e != nil && !errors.Is(e, stop) {
		fail(w, 400, "Ordner konnte nicht gelesen werden")
		return
	}
	chosen := []string{}
	if c.ViewMode == "dual" {
		for _, view := range []string{"wide", "zoom", "unknown"} {
			limit := 3
			if view == "unknown" {
				limit = 2
			}
			for i, name := range samples[view] {
				if i < limit {
					chosen = append(chosen, name)
				}
			}
		}
	} else {
		chosen = samples[""]
	}
	for _, name := range chosen {
		relative := strings.TrimPrefix(name, c.Folder+"/")
		t, err := a.previewTimestamp(r.Context(), c, name, relative)
		v := item{File: relative, Kind: "video", View: recordingView(c, name)}
		if strings.EqualFold(path.Ext(relative), ".jpg") || strings.EqualFold(path.Ext(relative), ".jpeg") {
			v.Kind = "image"
		}
		if err != nil {
			v.Error = err.Error()
		} else {
			if v.View == "zoom" {
				t = t.Add(time.Duration(c.ZoomOffset * float64(time.Second)))
			}
			v.Time = t.Format(time.RFC3339)
			file, openErr := openSource(a.root, name)
			if openErr != nil {
				v.Error = "Datei nicht lesbar"
			} else {
				_, _, openErr = probe(r.Context(), file)
				file.Close()
				if openErr != nil {
					v.Error = "Bild oder Video beschädigt oder nicht lesbar"
				}
			}
		}
		out = append(out, v)
	}
	jsonOut(w, 200, map[string]any{"examples": out, "limited": count > 10000, "detection": detection, "wideMarker": c.WideMarker, "zoomMarker": c.ZoomMarker})
}
