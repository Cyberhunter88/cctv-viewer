package viewer

import (
	"bytes"
	"context"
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

// nextNotifyState decides what to tell about a camera. report is false while there is nothing new.
func nextNotifyState(old notifyState, c Camera) (next notifyState, report bool) {
	next = old
	if c.AlertHours == nil || *c.AlertHours == 0 {
		// Turned off for this camera: forget it without a message.
		return notifyState{}, false
	}
	current := c.Alert
	if current == "" && old.reported == "stale" && c.LastRecording <= old.lastRecording {
		// No warning because the index did not look recently. Without a new recording nothing is solved.
		current = "stale"
	}
	if current == old.reported {
		next.candidate = current
		return next, false
	}
	if current != old.candidate {
		next.candidate = current
		return next, false
	}
	return notifyState{reported: current, candidate: current, lastRecording: c.LastRecording}, true
}

// checkNotifications compares every camera with the state reported last and sends all
// changes as one message, because a lost network share usually affects many cameras.
// A failed delivery keeps the old states, so the next check tries again.
func (a *App) checkNotifications(ctx context.Context) error {
	cfg := a.config()
	if cfg.NotifyURL == "" {
		a.notifyStates = nil
		return nil
	}
	cams, e := a.db.CamerasContext(ctx)
	if e != nil {
		return e
	}
	if e = a.cameraStatus(ctx, cams); e != nil {
		return e
	}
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
		a.notifyStates = states
		return nil
	}
	message.Event = "camera_ok"
	if broken {
		message.Event = "camera_alert"
	}
	message.Message = strings.Join(lines, "\n")
	if e = sendNotification(ctx, cfg, message); e != nil {
		a.notifyStates = quiet
		return e
	}
	a.notifyStates = states
	return nil
}

// watchNotifications is the only user of notifyStates.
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
