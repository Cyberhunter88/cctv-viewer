package viewer

import (
	"context"
	"crypto/cipher"
	"database/sql"
	"log/slog"
	"math"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Store writes through a single connection. Reads that do not depend on an open
// write transaction use a separate read-only pool, so playback, search and
// session checks are not queued behind index updates.
type Store struct {
	*sql.DB
	read    *sql.DB
	secrets cipher.AEAD
	// recordingsGeneration changes whenever indexed recordings may have changed;
	// it invalidates the cached per-camera statistics.
	recordingsGeneration atomic.Uint64
	statsMu              sync.Mutex
	stats                map[string]RecordingStats
	statsGeneration      uint64
	statsAt              time.Time
}

// RecordingStats summarizes the indexed videos of one camera.
type RecordingStats struct {
	Videos         int
	Bytes          int64
	FirstRecording float64
	LastRecording  float64
}

// RecordingsChanged invalidates the cached statistics after recordings were
// added, changed or removed.
func (s *Store) RecordingsChanged() { s.recordingsGeneration.Add(1) }

// CameraRecordingStats returns count, volume and time span of the videos per
// camera. Counting needs a pass over the whole index, so the result is reused
// until recordings change or it is older than maxAge.
func (s *Store) CameraRecordingStats(ctx context.Context, maxAge time.Duration) (map[string]RecordingStats, error) {
	s.statsMu.Lock()
	defer s.statsMu.Unlock()
	generation := s.recordingsGeneration.Load()
	if s.stats != nil && s.statsGeneration == generation && time.Since(s.statsAt) < maxAge {
		return s.stats, nil
	}
	rows, e := s.reader().QueryContext(ctx, `SELECT camera_id,COUNT(*),COALESCE(SUM(size),0),MIN(start),MAX(start+duration) FROM recordings WHERE codec!='jpeg' GROUP BY camera_id`)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	stats := map[string]RecordingStats{}
	for rows.Next() {
		var id string
		var item RecordingStats
		if e = rows.Scan(&id, &item.Videos, &item.Bytes, &item.FirstRecording, &item.LastRecording); e != nil {
			return nil, e
		}
		stats[id] = item
	}
	if e = rows.Err(); e != nil {
		return nil, e
	}
	// A change during the query bumped the generation, so the next call recounts.
	s.stats, s.statsGeneration, s.statsAt = stats, generation, time.Now()
	return stats, nil
}

func (s *Store) reader() *sql.DB {
	if s.read != nil {
		return s.read
	}
	return s.DB
}

func (s *Store) Close() error {
	var readErr error
	if s.read != nil {
		readErr = s.read.Close()
	}
	if err := s.DB.Close(); err != nil {
		return err
	}
	return readErr
}

func openReadPool(file string) (*sql.DB, error) {
	name := filepath.ToSlash(file)
	if !strings.HasPrefix(name, "/") {
		name = "/" + name
	}
	source := "file://" + (&url.URL{Path: name}).EscapedPath() + "?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)"
	db, err := sql.Open("sqlite", source)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	if err = db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

type Camera struct {
	ViewMode         string         `json:"viewMode"`
	WideMarker       string         `json:"wideMarker"`
	ZoomMarker       string         `json:"zoomMarker"`
	ZoomOffset       float64        `json:"zoomOffset"`
	SupportsZoom     bool           `json:"supportsZoom"`
	Detection        *ViewDetection `json:"detection,omitempty"`
	ID               string         `json:"id"`
	Name             string         `json:"name"`
	Folder           string         `json:"folder"`
	Pattern          string         `json:"pattern"`
	Timezone         string         `json:"timezone"`
	Offset           float64        `json:"offset"`
	Format           string         `json:"format"`
	Prefix           string         `json:"prefix"`
	IndexingMode     string         `json:"indexingMode"`
	DirectoryPattern string         `json:"directoryPattern"`
	SourceStatus     string         `json:"sourceStatus"`
	LastScan         int64          `json:"lastScan"`
	LastRecording    float64        `json:"lastRecording"`
	IndexedVideos    int            `json:"indexedVideos"`
	// AlertHours is the time without recordings after which the camera is reported,
	// 0 turns the warning off. A missing value keeps the stored or default one.
	AlertHours *int `json:"alertHours,omitempty"`
	// Alert is "offline", "stale" or empty; it is computed for the camera list.
	Alert string `json:"alert,omitempty"`
}
type Recording struct {
	View      string  `json:"view,omitempty"`
	ID        string  `json:"id"`
	CameraID  string  `json:"cameraId"`
	Path      string  `json:"-"`
	Start     float64 `json:"start"`
	Duration  float64 `json:"duration"`
	Codec     string  `json:"codec"`
	Container string  `json:"container"`
	Kind      string  `json:"kind"`
	Size      int64   `json:"-"`
	Mod       int64   `json:"-"`
}

func (s *Store) Cameras() ([]Camera, error) { return s.CamerasContext(context.Background()) }

// CamerasContext lists the cameras and stops when the request goes away.
func (s *Store) CamerasContext(ctx context.Context) ([]Camera, error) {
	rows, e := s.reader().QueryContext(ctx, `SELECT id,name,folder,pattern,timezone,offset,format,prefix,indexing_mode,directory_pattern,view_mode,wide_marker,zoom_marker,zoom_offset,supports_zoom,alert_hours FROM cameras ORDER BY name`)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []Camera{}
	for rows.Next() {
		var c Camera
		if e = rows.Scan(&c.ID, &c.Name, &c.Folder, &c.Pattern, &c.Timezone, &c.Offset, &c.Format, &c.Prefix, &c.IndexingMode, &c.DirectoryPattern, &c.ViewMode, &c.WideMarker, &c.ZoomMarker, &c.ZoomOffset, &c.SupportsZoom, &c.AlertHours); e != nil {
			return nil, e
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
func (s *Store) Camera(id string) (Camera, error) {
	var c Camera
	e := s.reader().QueryRow(`SELECT id,name,folder,pattern,timezone,offset,format,prefix,indexing_mode,directory_pattern,view_mode,wide_marker,zoom_marker,zoom_offset,supports_zoom,alert_hours FROM cameras WHERE id=?`, id).Scan(&c.ID, &c.Name, &c.Folder, &c.Pattern, &c.Timezone, &c.Offset, &c.Format, &c.Prefix, &c.IndexingMode, &c.DirectoryPattern, &c.ViewMode, &c.WideMarker, &c.ZoomMarker, &c.ZoomOffset, &c.SupportsZoom, &c.AlertHours)
	return c, e
}
func (s *Store) SaveCamera(c Camera) error {
	if c.ViewMode == "" {
		c.ViewMode = "single"
	}
	if c.IndexingMode == "" {
		c.IndexingMode = "partitioned"
	}
	if c.DirectoryPattern == "" {
		c.DirectoryPattern = "{YYYY}/{MM}/{DD}"
	}
	tx, e := s.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var old Camera
	e = tx.QueryRow(`SELECT folder,pattern,timezone,offset,format,indexing_mode,directory_pattern FROM cameras WHERE id=?`, c.ID).Scan(&old.Folder, &old.Pattern, &old.Timezone, &old.Offset, &old.Format, &old.IndexingMode, &old.DirectoryPattern)
	if e != nil && e != sql.ErrNoRows {
		return e
	}
	changed := e == nil && (old.Folder != c.Folder || old.Pattern != c.Pattern || old.Timezone != c.Timezone || old.Format != cameraFormat(c) || old.IndexingMode != c.IndexingMode || old.DirectoryPattern != c.DirectoryPattern)
	if changed {
		for _, table := range []string{"camera_days", "camera_scans", "recordings", "scan_schedule"} {
			if _, e = tx.Exec(`DELETE FROM `+table+` WHERE camera_id=?`, c.ID); e != nil {
				return e
			}
		}
	} else if e == nil && old.Offset != c.Offset {
		if _, e = tx.Exec(`UPDATE recordings SET start=start+? WHERE camera_id=?`, c.Offset-old.Offset, c.ID); e != nil {
			return e
		}
	}
	defer s.RecordingsChanged()
	_, e = tx.Exec(`INSERT INTO cameras(id,name,folder,pattern,timezone,offset,format,prefix,indexing_mode,directory_pattern,view_mode,wide_marker,zoom_marker,zoom_offset,supports_zoom,alert_hours) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,24)) ON CONFLICT(id) DO UPDATE SET name=excluded.name,folder=excluded.folder,pattern=excluded.pattern,timezone=excluded.timezone,offset=excluded.offset,format=excluded.format,prefix=excluded.prefix,indexing_mode=excluded.indexing_mode,directory_pattern=excluded.directory_pattern,view_mode=excluded.view_mode,wide_marker=excluded.wide_marker,zoom_marker=excluded.zoom_marker,zoom_offset=excluded.zoom_offset,supports_zoom=excluded.supports_zoom,alert_hours=COALESCE(?,cameras.alert_hours)`, c.ID, c.Name, c.Folder, c.Pattern, c.Timezone, c.Offset, cameraFormat(c), c.Prefix, c.IndexingMode, c.DirectoryPattern, c.ViewMode, c.WideMarker, c.ZoomMarker, c.ZoomOffset, c.SupportsZoom, c.AlertHours, c.AlertHours)
	if e != nil {
		return e
	}
	return tx.Commit()
}
func (s *Store) Recordings(camera string, from, to float64) ([]Recording, error) {
	c, err := s.Camera(camera)
	if err != nil {
		return nil, err
	}
	margin := math.Abs(c.ZoomOffset)
	rows, e := s.reader().Query(`SELECT id,camera_id,path,start,duration,codec,size,mod FROM recordings WHERE camera_id=? AND start<? AND start>? AND start+duration>? AND codec!='jpeg' ORDER BY start,id`, camera, to+margin, from-margin-maxRecordingSeconds, from-margin)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []Recording{}
	for rows.Next() {
		var r Recording
		if e = rows.Scan(&r.ID, &r.CameraID, &r.Path, &r.Start, &r.Duration, &r.Codec, &r.Size, &r.Mod); e != nil {
			return nil, e
		}
		r.Container = strings.ToLower(filepath.Ext(r.Path))
		r.Kind = "video"
		r.View = recordingView(c, r.Path)
		if r.View == "zoom" {
			r.Start += c.ZoomOffset
		}
		if r.Start < to && r.Start+r.Duration > from {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}
func (s *Store) DayRecordings(ctx context.Context, cameras []Camera, from, to float64) ([]Recording, error) {
	if len(cameras) == 0 {
		return []Recording{}, nil
	}
	byID := make(map[string]Camera, len(cameras))
	var margin float64
	for _, camera := range cameras {
		byID[camera.ID] = camera
		margin = math.Max(margin, math.Abs(camera.ZoomOffset))
	}
	// No indexed recording is longer than maxRecordingSeconds, so the start index
	// can skip the entire history before the requested day.
	rows, err := s.reader().QueryContext(ctx, `SELECT id,camera_id,path,start,duration,codec,size,mod FROM recordings WHERE start<? AND start>? AND start+duration>? AND codec!='jpeg' ORDER BY start,id`, to+margin, from-margin-maxRecordingSeconds, from-margin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	grouped := make(map[string][]Recording, len(cameras))
	for rows.Next() {
		var recording Recording
		if err := rows.Scan(&recording.ID, &recording.CameraID, &recording.Path, &recording.Start, &recording.Duration, &recording.Codec, &recording.Size, &recording.Mod); err != nil {
			return nil, err
		}
		camera, ok := byID[recording.CameraID]
		if !ok {
			continue
		}
		cameraMargin := math.Abs(camera.ZoomOffset)
		if recording.Start >= to+cameraMargin || recording.Start+recording.Duration <= from-cameraMargin {
			continue
		}
		recording.Container = strings.ToLower(filepath.Ext(recording.Path))
		recording.Kind = "video"
		recording.View = recordingView(camera, recording.Path)
		if recording.View == "zoom" {
			recording.Start += camera.ZoomOffset
		}
		if recording.Start < to && recording.Start+recording.Duration > from {
			grouped[camera.ID] = append(grouped[camera.ID], recording)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []Recording{}
	for _, camera := range cameras {
		out = append(out, grouped[camera.ID]...)
	}
	return out, nil
}
func (s *Store) Recording(id string) (Recording, error) {
	var r Recording
	e := s.reader().QueryRow(`SELECT id,camera_id,path,start,duration,codec,size,mod FROM recordings WHERE id=? AND codec!='jpeg'`, id).Scan(&r.ID, &r.CameraID, &r.Path, &r.Start, &r.Duration, &r.Codec, &r.Size, &r.Mod)
	r.Container = strings.ToLower(filepath.Ext(r.Path))
	// Images are excluded by the query, so every result is a video.
	r.Kind = "video"
	return r, e
}

// Cleanup removes expired sessions and sign-in flows and audit entries past their
// retention. A failure is logged, so the tables cannot grow unnoticed.
func (s *Store) Cleanup(ctx context.Context) {
	now := time.Now()
	for _, step := range []struct {
		table, query string
		arg          int64
	}{
		{"sessions", `DELETE FROM sessions WHERE expires<?`, now.Unix()},
		{"oidc_flows", `DELETE FROM oidc_flows WHERE expires<?`, now.Unix()},
		{"oidc_refresh", `DELETE FROM oidc_refresh WHERE checked<=? AND hash NOT IN (SELECT hash FROM sessions)`, now.Unix()},
		{"audit_log", `DELETE FROM audit_log WHERE ts<?`, now.Add(-auditRetention).Unix()},
	} {
		if _, err := s.ExecContext(ctx, step.query, step.arg); err != nil && ctx.Err() == nil {
			slog.Warn("Bereinigung abgelaufener Einträge fehlgeschlagen", "table", step.table, "error", err)
		}
	}
}
