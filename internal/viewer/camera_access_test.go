package viewer

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func accessCookie(t *testing.T, a *App, s Session) (*http.Cookie, string) {
	t.Helper()
	w := httptest.NewRecorder()
	if e := a.newSession(w, s); e != nil {
		t.Fatal(e)
	}
	cookie := w.Result().Cookies()[0]
	var current Session
	json.Unmarshal(request(a, "GET", "/api/session", nil, cookie, "").Body.Bytes(), &current)
	return cookie, current.CSRF
}

func accessFixture(t *testing.T) (*App, *http.Cookie, string) {
	t.Helper()
	a := testApp(t)
	for _, id := range []string{"garden", "cellar"} {
		folder := filepath.Join(a.cfg.RecordingsDir, id)
		os.Mkdir(folder, 0700)
		file := filepath.Join(folder, id+".mp4")
		testVideo(t, file, false)
		st, e := os.Stat(file)
		if e != nil {
			t.Fatal(e)
		}
		if e := a.db.SaveCamera(Camera{ID: id, Name: "Cam " + id, Folder: id, Pattern: "x", Timezone: "Europe/Berlin"}); e != nil {
			t.Fatal(e)
		}
		if _, e := a.db.Exec(`INSERT INTO recordings(id,camera_id,path,start,duration,codec,size,mod,filename) VALUES(?,?,?,?,1,'h264',?,?,?)`, "rec-"+id, id, id+"/"+id+".mp4", float64(1792000000), st.Size(), st.ModTime().UnixNano(), id+".mp4"); e != nil {
			t.Fatal(e)
		}
	}
	admin, s := login(t, a)
	return a, admin, s.CSRF
}

func TestCameraAccessCoversEveryViewerEndpoint(t *testing.T) {
	a, admin, csrf := accessFixture(t)
	save := func(body map[string]any) {
		t.Helper()
		if w := request(a, "POST", "/api/admin/users", body, admin, csrf); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	save(map[string]any{"username": "guest", "role": "viewer", "password": "a long guest password", "create": true, "restricted": true, "cameras": []string{"garden"}})
	save(map[string]any{"username": "family", "role": "viewer", "password": "a long family password", "create": true})
	guest, guestCSRF := accessCookie(t, a, Session{Subject: "guest", Name: "guest", Role: "viewer", Kind: "local"})
	family, _ := accessCookie(t, a, Session{Subject: "family", Name: "family", Role: "viewer", Kind: "local"})
	a.index.mu.Lock()
	a.index.status.Cameras = []CameraScanStatus{{ID: "garden", Name: "Cam garden", State: "running"}, {ID: "cellar", Name: "Cam cellar", State: "running"}}
	a.index.status.Warnings = []string{"Cam cellar: Quelle nicht erreichbar"}
	a.index.status.Camera = "Cam garden · Cam cellar"
	a.index.status.Active = []string{"Cam garden", "Cam cellar"}
	a.index.mu.Unlock()

	date := time.Unix(1792000000, 0).In(mustBerlin())
	for _, url := range []string{"/api/cameras", "/api/day?refresh=1&date=" + date.Format("2006-01-02"), "/api/search", "/api/live", "/api/scan"} {
		for name, tc := range map[string]struct {
			cookie *http.Cookie
			cellar bool
		}{"guest": {guest, false}, "family": {family, true}, "admin": {admin, true}} {
			w := request(a, "GET", url, nil, tc.cookie, "")
			if w.Code != 200 || !strings.Contains(w.Body.String(), "garden") || strings.Contains(w.Body.String(), "cellar") != tc.cellar {
				t.Error(name, url, w.Code, w.Body.String())
			}
		}
	}
	var found struct{ Total int }
	json.Unmarshal(request(a, "GET", "/api/search", nil, guest, "").Body.Bytes(), &found)
	if found.Total != 1 {
		t.Error("search count reveals other cameras", found.Total)
	}
	for _, kind := range []string{"file", "thumbnail"} {
		missing := request(a, "GET", "/api/recordings/none/"+kind, nil, guest, "")
		denied := request(a, "GET", "/api/recordings/rec-cellar/"+kind, nil, guest, "")
		if denied.Code != 404 || denied.Body.String() != missing.Body.String() {
			t.Error(kind, denied.Code, denied.Body.String())
		}
		if w := request(a, "GET", "/api/recordings/rec-garden/"+kind, nil, guest, ""); w.Code != 200 {
			t.Error(kind, w.Code, w.Body.String())
		}
	}
	if w := request(a, "POST", "/api/streams", map[string]any{"recording": "rec-cellar"}, guest, guestCSRF); w.Code != 404 {
		t.Error("stream of another camera", w.Code)
	}
	if w := request(a, "GET", "/api/live/cellar/ws?mode=mse", nil, guest, ""); w.Code != 404 {
		t.Error("live stream of another camera", w.Code)
	}
	for _, method := range []string{"GET", "PUT"} {
		if w := request(a, method, "/api/admin/camera-groups", map[string]any{"groups": []any{}}, guest, guestCSRF); w.Code != 403 {
			t.Error("viewer reached group rules", w.Code)
		}
	}

	// A stream that is already running ends with the right to its camera.
	w := request(a, "POST", "/api/streams", map[string]any{"recording": "rec-garden"}, guest, guestCSRF)
	if w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	var stream struct{ URL string }
	json.Unmarshal(w.Body.Bytes(), &stream)
	if w = request(a, "GET", stream.URL, nil, guest, ""); w.Code != 200 {
		t.Fatal(w.Code)
	}
	// Saving without the fields keeps the rule; changing it needs no new sign-in.
	save(map[string]any{"username": "guest", "role": "viewer"})
	if w = request(a, "GET", "/api/recordings/rec-cellar/file", nil, guest, ""); w.Code == 200 {
		t.Fatal("rule lost")
	}
	guest, _ = accessCookie(t, a, Session{Subject: "guest", Name: "guest", Role: "viewer", Kind: "local"})
	if _, e := a.db.Exec(`DELETE FROM cameras WHERE id='garden'`); e != nil {
		t.Fatal(e)
	}
	if w = request(a, "GET", "/api/cameras", nil, guest, ""); strings.TrimSpace(w.Body.String()) != "[]" {
		t.Fatal("deleting the last camera opened all others", w.Body.String())
	}
	if w = request(a, "POST", "/api/admin/users", map[string]any{"username": "guest", "role": "viewer", "restricted": true, "cameras": []string{"none"}}, admin, csrf); w.Code != 400 {
		t.Fatal("unknown camera accepted", w.Code)
	}
	if w = request(a, "DELETE", "/api/admin/users/guest", nil, admin, csrf); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if rules, e := a.db.cameraRules(t.Context(), "local"); e != nil || len(rules) != 0 {
		t.Fatal("rule outlived its account", rules, e)
	}
}

func TestStreamEndsWithCameraRight(t *testing.T) {
	a, admin, csrf := accessFixture(t)
	if w := request(a, "PUT", "/api/admin/camera-groups", map[string]any{"groups": []any{map[string]any{"group": "g", "cameras": []string{"garden"}}}}, admin, csrf); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	s := Session{Subject: "x", Name: "x", Role: "viewer", Kind: "oidc", Groups: []string{"g"}}
	access, e := a.cameraAccess(t.Context(), s)
	if e != nil || !access.allows("garden") || access.allows("cellar") {
		t.Fatal(access, e)
	}
	cookie, guestCSRF := accessCookie(t, a, Session{Subject: "test2", Name: "test2", Role: "viewer", Kind: "local"})
	w := request(a, "POST", "/api/streams", map[string]any{"recording": "rec-garden"}, cookie, guestCSRF)
	var stream struct{ URL string }
	json.Unmarshal(w.Body.Bytes(), &stream)
	if w.Code != 201 || request(a, "GET", stream.URL, nil, cookie, "").Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if _, e := a.db.Exec(`INSERT INTO camera_restrictions VALUES('local','test2')`); e != nil {
		t.Fatal(e)
	}
	if w = request(a, "GET", stream.URL, nil, cookie, ""); w.Code != 404 {
		t.Fatal("running stream kept", w.Code)
	}
}

func TestCameraGroupsCombine(t *testing.T) {
	a, admin, csrf := accessFixture(t)
	put := func(groups ...any) int {
		return request(a, "PUT", "/api/admin/camera-groups", map[string]any{"groups": groups}, admin, csrf).Code
	}
	rule := func(group string, cameras ...string) any {
		return map[string]any{"group": group, "cameras": append([]string{}, cameras...)}
	}
	if code := put(rule("outside", "garden"), rule("inside", "cellar"), rule("nothing")); code != 200 {
		t.Fatal(code)
	}
	for name, tc := range map[string]struct {
		groups         []string
		garden, cellar bool
	}{
		"no rule": {[]string{"family"}, true, true}, "no group": {nil, true, true},
		"one": {[]string{"outside", "family"}, true, false}, "union": {[]string{"outside", "inside"}, true, true},
		"empty rule": {[]string{"nothing"}, false, false}, "empty and one": {[]string{"nothing", "inside"}, false, true},
	} {
		access, e := a.cameraAccess(t.Context(), Session{Subject: "outside", Role: "viewer", Kind: "oidc", Groups: tc.groups})
		if e != nil || access.allows("garden") != tc.garden || access.allows("cellar") != tc.cellar {
			t.Error(name, access, e)
		}
	}
	if access, _ := a.cameraAccess(t.Context(), Session{Role: "admin", Kind: "oidc", Groups: []string{"nothing"}}); !access.all {
		t.Error("administrator restricted")
	}
	// A local account named like a group is not affected by the group's rule.
	if access, _ := a.cameraAccess(t.Context(), Session{Subject: "nothing", Role: "viewer", Kind: "local"}); !access.all {
		t.Error("group rule applied to a local account")
	}
	for name, code := range map[string]int{"blank": put(rule(" ")), "duplicate": put(rule("a"), rule("a")), "unknown": put(rule("a", "none"))} {
		if code != 400 {
			t.Error(name, code)
		}
	}
	if rules, e := a.db.cameraRules(t.Context(), "group"); e != nil || len(rules) != 3 {
		t.Error("rejected change was stored", rules, e)
	}
}

// A failed RTSP share names its listen address; viewers do not need it and do not see it.
func TestLiveShareFailureOnlyReachesAdmins(t *testing.T) {
	a, admin, _ := accessFixture(t)
	viewer, _ := accessCookie(t, a, Session{Subject: "family", Name: "family", Role: "viewer", Kind: "local"})
	a.live.close()
	a.live.mu.Lock()
	a.live.ready, a.live.message, a.live.shareMessage = true, "", "RTSP-Freigabe konnte nicht auf 192.0.2.7:8554 starten"
	a.live.mu.Unlock()
	message := func(cookie *http.Cookie) string {
		t.Helper()
		var info struct{ Message string }
		w := request(a, "GET", "/api/live", nil, cookie, "")
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &info) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		return info.Message
	}
	if got := message(viewer); got != "" {
		t.Fatal("viewer saw the share failure", got)
	}
	if got := message(admin); !strings.Contains(got, "192.0.2.7:8554") {
		t.Fatal("admin lost the share failure", got)
	}
}
