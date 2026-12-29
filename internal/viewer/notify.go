package viewer

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	notifyInterval = time.Minute
	notifyJSON     = "json"
	notifyText     = "text"
)

// notifyState is what the receiver was told about a camera. A new state has to be
// seen twice in a row, so a short interruption of a network share stays quiet.
type notifyState struct {
	reported, candidate string
	// lastRecording is the newest recording when the camera was reported as stale.
	lastRecording float64
}

type notifyCamera struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	State         string `json:"state"`
	LastRecording string `json:"lastRecording,omitempty"`
}

type notifyMessage struct {
	Event   string         `json:"event"`
	Message string         `json:"message"`
	Time    string         `json:"time"`
	Cameras []notifyCamera `json:"cameras,omitempty"`
	Disks   []notifyDisk   `json:"disks,omitempty"`
}

func validNotifyURL(raw string) error {
	if raw == "" {
		return nil
	}
	u, e := url.Parse(raw)
	if e != nil || len(raw) > 500 || u.Scheme != "http" && u.Scheme != "https" || u.Hostname() == "" || u.Fragment != "" {
		return errors.New("Adresse für Benachrichtigungen muss eine http- oder https-URL sein")
	}
	return nil
}

// notifySettings describes the receiver without its address, which often contains a token.
func notifySettings(c Config) map[string]any {
	host := ""
	if u, e := url.Parse(c.NotifyURL); e == nil {
		host = u.Host
	}
	return map[string]any{"set": c.NotifyURL != "", "host": host, "format": c.NotifyFormat}
}

// Redirects are not followed: the configured address is the only destination.
var notifyClient = &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func sendNotification(ctx context.Context, cfg Config, message notifyMessage) error {
	message.Time = time.Now().UTC().Format(time.RFC3339)
	body, contentType := []byte(message.Message), "text/plain; charset=utf-8"
	if cfg.NotifyFormat != notifyText {
		var e error
		if body, e = json.Marshal(message); e != nil {
			return e
		}
		contentType = "application/json; charset=utf-8"
	}
	r, e := http.NewRequestWithContext(ctx, http.MethodPost, cfg.NotifyURL, bytes.NewReader(body))
	if e != nil {
		return errors.New("Adresse ungültig")
	}
	r.Header.Set("Content-Type", contentType)
	r.Header.Set("User-Agent", "cctv-viewer")
	response, e := notifyClient.Do(r)
	if e != nil {
		// The transport error repeats the address and with it a possible token.
		return errors.New("Empfänger nicht erreichbar")
	}
	response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return fmt.Errorf("Empfänger antwortet mit Status %d", response.StatusCode)
	}
	return nil
}

func notifyLine(c Camera, state string) string {
	switch state {
	case "offline":
		return c.Name + ": Aufnahmeordner nicht erreichbar"
	case "stale":
		return c.Name + ": keine neue Aufnahme seit " + time.Unix(int64(c.LastRecording), 0).In(mustBerlin()).Format("02.01.2006, 15:04") + " Uhr"
	}
	return c.Name + ": wieder in Ordnung"
}

// advance takes over what a check found. report is true once a change was seen twice in a row.
func (s notifyState) advance(current string) (next notifyState, report bool) {
	if current == s.reported || current != s.candidate {
		s.candidate = current
		return s, false
	}
	return notifyState{reported: current, candidate: current}, true
}

// nextNotifyState decides what to tell about a camera. report is false while there is nothing new.
func nextNotifyState(old notifyState, c Camera) (next notifyState, report bool) {
	if c.AlertHours == nil || *c.AlertHours == 0 {
		// Turned off for this camera: forget it without a message.
		return notifyState{}, false
	}
	current := c.Alert
	if current == "" && old.reported == "stale" && c.LastRecording <= old.lastRecording {
		// No warning because the index did not look recently. Without a new recording nothing is solved.
		current = "stale"
	}
	if next, report = old.advance(current); report {
		next.lastRecording = c.LastRecording
	}
	return next, report
}

const notifyStateKey = "notify"

// storedNotifyState is the part of notifyState that has to survive a restart.
type storedNotifyState struct {
	Reported      string  `json:"reported"`
	LastRecording float64 `json:"lastRecording"`
}

// loadNotifyStates reads what the receiver was told before a restart. Otherwise an ongoing
// failure would be reported again and one solved meanwhile would never be reported as solved.
func (a *App) loadNotifyStates(ctx context.Context) (map[string]notifyState, error) {
	var raw string
	e := a.db.QueryRowContext(ctx, `SELECT value FROM app_state WHERE key=?`, notifyStateKey).Scan(&raw)
	if errors.Is(e, sql.ErrNoRows) {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	// Every value of this table is stored encrypted.
	if raw, e = a.db.openSecret(raw, secretScope("app_state", notifyStateKey, "value")); e != nil {
		return nil, e
	}
	stored := map[string]storedNotifyState{}
	if e = json.Unmarshal([]byte(raw), &stored); e != nil {
		return nil, e
	}
	states := make(map[string]notifyState, len(stored))
	for id, s := range stored {
		states[id] = notifyState{reported: s.Reported, candidate: s.Reported, lastRecording: s.LastRecording}
	}
	a.notifySaved = raw
	return states, nil
}

// setNotifyStates keeps the states and stores the reported failures when they changed. A failed
// write only affects the next restart, so it is logged and tried again with the next check.
func (a *App) setNotifyStates(ctx context.Context, states map[string]notifyState) {
	a.notifyStates = states
	stored := map[string]storedNotifyState{}
	for id, s := range states {
		if s.reported != "" {
			stored[id] = storedNotifyState{s.reported, s.lastRecording}
		}
	}
	raw := ""
	if len(stored) > 0 {
		// Maps are encoded with sorted keys, so equal states give equal text.
		b, _ := json.Marshal(stored)
		raw = string(b)
	}
	if raw == a.notifySaved {
		return
	}
	var e error
	if raw == "" {
		_, e = a.db.ExecContext(ctx, `DELETE FROM app_state WHERE key=?`, notifyStateKey)
	} else {
		var sealed string
		if sealed, e = a.db.sealSecret(raw, secretScope("app_state", notifyStateKey, "value")); e == nil {
			_, e = a.db.ExecContext(ctx, `INSERT INTO app_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, notifyStateKey, sealed)
		}
	}
	if e != nil {
		slog.Warn("Gemeldete Warnungen nicht gespeichert", "error", e)
		return
	}
	a.notifySaved = raw
}

// keepNotifyStates replaces the states of the file systems or those of the cameras and keeps the others.
func (a *App) keepNotifyStates(ctx context.Context, disks bool, states map[string]notifyState) {
	for key, s := range a.notifyStates {
		if strings.HasPrefix(key, diskStatePrefix) != disks {
			states[key] = s
		}
	}
	a.setNotifyStates(ctx, states)
}

// checkNotifications compares the cameras and their file systems with the states reported last.
// A failed delivery keeps the old states, so the next check tries again.
func (a *App) checkNotifications(ctx context.Context) error {
	cfg := a.config()
	if !a.notifyLoaded {
		states, e := a.loadNotifyStates(ctx)
		if e != nil {
			// Without the stored state an ongoing failure is reported once more.
			slog.Warn("Gemeldete Warnungen nicht lesbar", "error", e)
		}
		a.notifyStates, a.notifyLoaded = states, true
	}
	if cfg.NotifyURL == "" {
		a.setNotifyStates(ctx, nil)
		return nil
	}
	cams, e := a.db.CamerasContext(ctx)
	if e != nil {
		return e
	}
	if e = a.cameraStatus(ctx, cams); e != nil {
		return e
	}
	return errors.Join(a.notifyCameras(ctx, cfg, cams), a.notifyDisks(ctx, cfg, cams))
}

// notifyCameras sends all changes as one message, because a lost network share usually
// affects many cameras.
func (a *App) notifyCameras(ctx context.Context, cfg Config, cams []Camera) error {
	quiet, states := map[string]notifyState{}, map[string]notifyState{}
	message, lines, broken := notifyMessage{}, []string{}, false
	for _, c := range cams {
		old := a.notifyStates[c.ID]
		next, report := nextNotifyState(old, c)
		quiet[c.ID], states[c.ID] = next, next
		if !report {
			continue
		}
		quiet[c.ID] = old
		state := next.reported
		if state == "" {
			state = "ok"
		} else {
			broken = true
		}
		entry := notifyCamera{ID: c.ID, Name: c.Name, State: state}
		if c.LastRecording > 0 {
			entry.LastRecording = time.Unix(int64(c.LastRecording), 0).UTC().Format(time.RFC3339)
		}
		message.Cameras = append(message.Cameras, entry)
		lines = append(lines, notifyLine(c, state))
	}
	if len(lines) == 0 {
		a.keepNotifyStates(ctx, false, states)
		return nil
	}
	message.Event = "camera_ok"
	if broken {
		message.Event = "camera_alert"
	}
	message.Message = strings.Join(lines, "\n")
	if e := sendNotification(ctx, cfg, message); e != nil {
		a.keepNotifyStates(ctx, false, quiet)
		return e
	}
	a.keepNotifyStates(ctx, false, states)
	return nil
}

// watchNotifications is the only user of notifyStates, notifyLoaded and notifySaved.
func (a *App) watchNotifications() {
	defer a.work.Done()
	ticker := time.NewTicker(notifyInterval)
	defer ticker.Stop()
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-ticker.C:
			if e := a.checkNotifications(a.ctx); e != nil && a.ctx.Err() == nil {
				slog.Warn("Benachrichtigung nicht zugestellt", "error", e)
			}
		}
	}
}

func (a *App) testNotification(w http.ResponseWriter, r *http.Request) {
	cfg := a.config()
	if cfg.NotifyURL == "" {
		fail(w, 400, "Keine Adresse gespeichert")
		return
	}
	if e := sendNotification(r.Context(), cfg, notifyMessage{Event: "test", Message: "Testnachricht vom CCTV Viewer"}); e != nil {
		fail(w, 502, "Testnachricht nicht zugestellt: "+e.Error())
		return
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
}
