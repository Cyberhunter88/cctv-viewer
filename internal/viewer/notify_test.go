package viewer

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type notifyReceiver struct {
	mu     sync.Mutex
	bodies []string
	types  []string
	status int
	*httptest.Server
}

func newNotifyReceiver(t *testing.T) *notifyReceiver {
	t.Helper()
	r := &notifyReceiver{status: 204}
	r.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, in *http.Request) {
		body, _ := io.ReadAll(in.Body)
		r.mu.Lock()
		defer r.mu.Unlock()
		if in.URL.Path == "/elsewhere" {
			t.Error("redirect was followed")
		}
		w.Header().Set("Location", "/elsewhere")
		w.WriteHeader(r.status)
		if r.status == 204 {
			r.bodies, r.types = append(r.bodies, string(body)), append(r.types, in.Header.Get("Content-Type"))
		}
	}))
	t.Cleanup(r.Close)
	return r
}

func (r *notifyReceiver) take() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.bodies
	r.bodies = nil
	return out
}

func TestNextNotifyState(t *testing.T) {
	hours, off := 24, 0
	camera := func(alert string, last float64) Camera {
		return Camera{Alert: alert, LastRecording: last, AlertHours: &hours}
	}
	type step struct {
		camera Camera
		report bool
		state  string
	}
	for name, steps := range map[string][]step{
		"short interruption stays quiet": {{camera("offline", 1), false, ""}, {camera("", 1), false, ""}, {camera("offline", 1), false, ""}},
		"offline and back":               {{camera("offline", 1), false, ""}, {camera("offline", 1), true, "offline"}, {camera("offline", 1), false, "offline"}, {camera("", 1), false, "offline"}, {camera("", 1), true, ""}},
		"stale needs a new recording":    {{camera("stale", 5), false, ""}, {camera("stale", 5), true, "stale"}, {camera("", 5), false, "stale"}, {camera("", 5), false, "stale"}, {camera("", 6), false, "stale"}, {camera("", 6), true, ""}},
		"turned off is forgotten":        {{camera("offline", 1), false, ""}, {camera("offline", 1), true, "offline"}, {Camera{AlertHours: &off}, false, ""}, {camera("", 1), false, ""}},
	} {
		state := notifyState{}
		for i, s := range steps {
			var report bool
			if state, report = nextNotifyState(state, s.camera); report != s.report || state.reported != s.state {
				t.Fatalf("%s, step %d: report=%v state=%+v", name, i, report, state)
			}
		}
	}
}

func TestNotificationsReportChangesTogether(t *testing.T) {
	a := testApp(t)
	receiver := newNotifyReceiver(t)
	hours := 24
	for _, id := range []string{"front", "garden"} {
		if e := a.db.SaveCamera(Camera{ID: id, Name: "Kamera " + id, Folder: id, AlertHours: &hours}); e != nil {
			t.Fatal(e)
		}
	}
	check := func() error { t.Helper(); return a.checkNotifications(t.Context()) }
	// Without an address nothing is sent.
	if e := check(); e != nil || a.notifyStates != nil {
		t.Fatal(e, a.notifyStates)
	}
	a.cfgMu.Lock()
	a.cfg.NotifyURL = receiver.URL + "/hook?token=SECRETTOKEN"
	a.cfgMu.Unlock()
	if e := check(); e != nil || len(receiver.take()) != 0 {
		t.Fatal("reported after one check", e)
	}
	// A failed delivery is repeated with the next check and does not reveal the address.
	for _, status := range []int{500, 302} {
		receiver.mu.Lock()
		receiver.status = status
		receiver.mu.Unlock()
		if e := check(); e == nil || strings.Contains(e.Error(), "SECRETTOKEN") {
			t.Fatal(e)
		}
	}
	receiver.mu.Lock()
	receiver.status = 204
	receiver.mu.Unlock()
	if e := check(); e != nil {
		t.Fatal(e)
	}
	got := receiver.take()
	var message notifyMessage
	if len(got) != 1 || json.Unmarshal([]byte(got[0]), &message) != nil {
		t.Fatal(got)
	}
	if message.Event != "camera_alert" || len(message.Cameras) != 2 || message.Cameras[0].State != "offline" || !strings.Contains(message.Message, "Kamera garden: Aufnahmeordner nicht erreichbar") {
		t.Fatalf("%+v", message)
	}
	if e := check(); e != nil || len(receiver.take()) != 0 {
		t.Fatal("unchanged state reported again", e)
	}
	if e := os.Mkdir(filepath.Join(a.cfg.RecordingsDir, "front"), 0700); e != nil {
		t.Fatal(e)
	}
	a.cfgMu.Lock()
	a.cfg.NotifyFormat = notifyText
	a.cfgMu.Unlock()
	check()
	check()
	if got = receiver.take(); len(got) != 1 || got[0] != "Kamera front: wieder in Ordnung" || !strings.HasPrefix(receiver.types[len(receiver.types)-1], "text/plain") {
		t.Fatal(got)
	}
	receiver.Close()
	if e := sendNotification(t.Context(), a.config(), notifyMessage{}); e == nil || strings.Contains(e.Error(), "SECRETTOKEN") {
		t.Fatal(e)
	}
}

func TestReportedFailuresSurviveRestart(t *testing.T) {
	a := testApp(t)
	receiver := newNotifyReceiver(t)
	hours := 24
	for _, id := range []string{"front", "garden"} {
		if e := a.db.SaveCamera(Camera{ID: id, Name: id, Folder: id, AlertHours: &hours}); e != nil {
			t.Fatal(e)
		}
	}
	a.cfgMu.Lock()
	a.cfg.NotifyURL, a.cfg.NotifyFormat = receiver.URL, notifyText
	a.cfgMu.Unlock()
	check := func(times int) []string {
		t.Helper()
		for range times {
			if e := a.checkNotifications(t.Context()); e != nil {
				t.Fatal(e)
			}
		}
		return receiver.take()
	}
	restart := func() { a.notifyStates, a.notifyLoaded, a.notifySaved = nil, false, "" }
	if got := check(2); len(got) != 1 {
		t.Fatal(got)
	}
	var stored string
	if e := a.db.QueryRow(`SELECT value FROM app_state WHERE key='notify'`).Scan(&stored); e != nil || !strings.HasPrefix(stored, secretPrefix) {
		t.Fatal("stored state is missing or not encrypted", e)
	}
	restart()
	if got := check(3); len(got) != 0 {
		t.Fatal("ongoing failure reported again", got)
	}
	// One camera returns while the server is down.
	if e := os.Mkdir(filepath.Join(a.cfg.RecordingsDir, "front"), 0700); e != nil {
		t.Fatal(e)
	}
	restart()
	if got := check(2); len(got) != 1 || got[0] != "front: wieder in Ordnung" {
		t.Fatal(got)
	}
	// Without a receiver nothing stays stored.
	a.cfgMu.Lock()
	a.cfg.NotifyURL = ""
	a.cfgMu.Unlock()
	check(1)
	var rows int
	if e := a.db.QueryRow(`SELECT COUNT(*) FROM app_state WHERE key='notify'`).Scan(&rows); e != nil || rows != 0 {
		t.Fatal(rows, e)
	}
}

func TestNotificationAddressStaysSecret(t *testing.T) {
	a := testApp(t)
	receiver := newNotifyReceiver(t)
	cookie, s := login(t, a)
	save := func(values map[string]any, reset ...string) int {
		return request(a, "PUT", "/api/admin/settings", map[string]any{"version": a.settingsVersion, "values": values, "reset": reset}, cookie, s.CSRF).Code
	}
	test := func() *httptest.ResponseRecorder {
		return request(a, "POST", "/api/admin/notifications/test", nil, cookie, s.CSRF)
	}
	if w := test(); w.Code != 400 {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, bad := range []string{"ftp://example.org/x", "example.org", "https://", "https://example.org/#x", "https://example.org/" + strings.Repeat("a", 500)} {
		if code := save(map[string]any{"notifyURL": bad}); code != 400 {
			t.Fatal(bad, code)
		}
	}
	if code := save(map[string]any{"notifyFormat": "xml"}); code != 400 {
		t.Fatal(code)
	}
	if code := save(map[string]any{"notifyURL": receiver.URL + "/SECRETTOKEN", "notifyFormat": "text"}); code != 200 {
		t.Fatal(code)
	}
	for _, path := range []string{"/api/admin/settings", "/api/admin/backup", "/api/admin/audit"} {
		w := request(a, "GET", path, nil, cookie, "")
		if w.Code != 200 || strings.Contains(w.Body.String(), "SECRETTOKEN") {
			t.Fatal(path, w.Code, w.Body.String())
		}
	}
	if w := request(a, "GET", "/api/admin/settings", nil, cookie, ""); !strings.Contains(w.Body.String(), `"notify":{"format":"text","host":"127.0.0.1:`) {
		t.Fatal(w.Body.String())
	}
	if w := test(); w.Code != 200 || len(receiver.take()) != 1 {
		t.Fatal(w.Code, w.Body.String())
	}
	receiver.Close()
	if w := test(); w.Code != 502 || strings.Contains(w.Body.String(), "SECRETTOKEN") {
		t.Fatal(w.Code, w.Body.String())
	}
	if code := save(map[string]any{}, "notifyURL"); code != 200 || a.config().NotifyURL != "" {
		t.Fatal(code)
	}
	if w := request(a, "POST", "/api/admin/notifications/test", nil, nil, ""); w.Code != 401 {
		t.Fatal(w.Code)
	}
}
