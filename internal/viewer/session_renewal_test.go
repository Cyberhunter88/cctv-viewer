package viewer

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// adminRequest calls a handler directly, without the sign-in in front of it.
func adminRequest(url string) *http.Request {
	r := httptest.NewRequest("GET", url, nil)
	return r.WithContext(context.WithValue(r.Context(), sessionKey, Session{Subject: "test", Role: "admin", Kind: "local"}))
}

func sessionTimes(t *testing.T, a *App, cookie *http.Cookie) (created, expires int64) {
	t.Helper()
	if e := a.db.QueryRow(`SELECT created,expires FROM sessions WHERE hash=?`, digest(cookie.Value)).Scan(&created, &expires); e != nil {
		t.Fatal(e)
	}
	return created, expires
}

func renewedCookie(w *httptest.ResponseRecorder) *http.Cookie {
	for _, c := range w.Result().Cookies() {
		if c.Name == "ctv_session" {
			return c
		}
	}
	return nil
}

func TestSessionIsRenewedWhileUsed(t *testing.T) {
	a := testApp(t)
	a.cfgMu.Lock()
	a.cfg.SessionTTL = 30 * 24 * time.Hour
	a.cfgMu.Unlock()
	cookie, _ := login(t, a)
	now := time.Now().Unix()
	ttl := int64(a.cfg.SessionTTL.Seconds())
	set := func(created, expires int64) {
		t.Helper()
		if _, e := a.db.Exec(`UPDATE sessions SET created=?,expires=?`, created, expires); e != nil {
			t.Fatal(e)
		}
	}
	if w := request(a, "GET", "/api/session", nil, cookie, ""); w.Code != 200 || renewedCookie(w) != nil {
		t.Fatal("a fresh session must not be written again")
	}
	set(now-10*86400, now+20*86400)
	w := request(a, "GET", "/api/session", nil, cookie, "")
	renewed := renewedCookie(w)
	if _, expires := sessionTimes(t, a, cookie); expires < now+ttl || renewed == nil || renewed.Value != cookie.Value || int64(renewed.MaxAge) < ttl-5 {
		t.Fatal("session not extended", expires-now, renewed)
	}
	// 90 days after the sign-in the session ends however often it is used.
	limit := int64(maxSessionLifetime.Seconds())
	set(now-limit+5*86400, now+86400)
	request(a, "GET", "/api/session", nil, cookie, "")
	if created, expires := sessionTimes(t, a, cookie); expires != created+limit {
		t.Fatal("absolute limit", expires-created)
	}
	// A shorter duration applies to open sessions as well.
	a.cfgMu.Lock()
	a.cfg.SessionTTL = time.Hour
	a.cfgMu.Unlock()
	request(a, "GET", "/api/session", nil, cookie, "")
	if _, expires := sessionTimes(t, a, cookie); expires > time.Now().Unix()+3600 {
		t.Fatal("shortened duration ignored")
	}
	set(now-3*86400, now-1)
	if w = request(a, "GET", "/api/session", nil, cookie, ""); w.Code != 401 || renewedCookie(w) != nil {
		t.Fatal("expired session revived", w.Code)
	}
}

func TestRenewalDoesNotReviveEndedSession(t *testing.T) {
	a := testApp(t)
	cookie, s := login(t, a)
	r := httptest.NewRequest("GET", "/api/session", nil)
	r.AddCookie(cookie)
	current, e := a.session(r)
	if e != nil {
		t.Fatal(e)
	}
	if w := request(a, "POST", "/api/logout", nil, cookie, s.CSRF); w.Code != 200 {
		t.Fatal(w.Code)
	}
	// The request read its session before the sign-out and renews it afterwards.
	current.expires -= 3000
	w := httptest.NewRecorder()
	a.renewSession(w, r, current)
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM sessions`).Scan(&n)
	if n != 0 || renewedCookie(w) != nil {
		t.Fatal("ended session came back")
	}
}

func TestOIDCSessionsSurviveRestartUntilConfigurationChanges(t *testing.T) {
	a := testApp(t)
	count := func() (n int) {
		a.db.QueryRow(`SELECT COUNT(*) FROM sessions WHERE kind='oidc'`).Scan(&n)
		return n
	}
	a.cfgMu.Lock()
	a.cfg.OIDCIssuer, a.cfg.OIDCSecret, a.cfg.AllowedGroups = "https://id.example", "secret", []string{"family"}
	a.cfgMu.Unlock()
	if e := a.reconcileOIDCSessions(); e != nil {
		t.Fatal(e)
	}
	add := func() {
		t.Helper()
		if e := a.newSession(httptest.NewRecorder(), Session{Subject: "https://id.example\x00user", Name: "user", Role: "viewer", Kind: "oidc", Groups: []string{"family"}}); e != nil {
			t.Fatal(e)
		}
	}
	add()
	if e := a.reconcileOIDCSessions(); e != nil || count() != 1 {
		t.Fatal("unchanged configuration ended the session", e)
	}
	for name, change := range map[string]func(){
		"group":  func() { a.cfg.AllowedGroups = []string{"guests"} },
		"secret": func() { a.cfg.OIDCSecret = "other" },
		"issuer": func() { a.cfg.OIDCIssuer = "" },
	} {
		a.cfgMu.Lock()
		change()
		a.cfgMu.Unlock()
		if e := a.reconcileOIDCSessions(); e != nil || count() != 0 {
			t.Fatal(name, "change kept the session", e)
		}
		add()
	}
	var stored string
	if e := a.db.QueryRow(`SELECT value FROM app_state WHERE key='oidc'`).Scan(&stored); e != nil || len(stored) < 8 || stored[:7] != secretPrefix {
		t.Fatal("fingerprint is not encrypted", e)
	}
}

func TestUpgradeToVersion8(t *testing.T) {
	for minutes, kept := range map[string]bool{"480": false, "60": true} {
		dir := t.TempDir()
		store, e := OpenStore(dir)
		if e != nil {
			t.Fatal(e)
		}
		payload, e := store.sealSettings(`{"sessionMinutes":` + minutes + `,"cacheMB":64}`)
		if e != nil {
			t.Fatal(e)
		}
		for _, query := range []string{
			`ALTER TABLE sessions DROP COLUMN created`, `ALTER TABLE sessions DROP COLUMN group_list`, `ALTER TABLE cameras DROP COLUMN alert_hours`,
			`DROP TABLE app_state`, `DROP TABLE camera_access`, `DROP TABLE camera_restrictions`,
			`INSERT INTO settings VALUES(1,3,'` + payload + `')`,
			`INSERT INTO cameras(id,name,folder,pattern,timezone) VALUES('c','c','c','','UTC')`,
			`PRAGMA user_version=7`,
		} {
			if _, e = store.Exec(query); e != nil {
				t.Fatal(query, e)
			}
		}
		csrf, _ := store.sealSecret("csrf", secretScope("sessions", "s", "csrf"))
		if _, e = store.Exec(`INSERT INTO sessions VALUES('s','u','u','viewer','local',?,9999999999)`, csrf); e != nil {
			t.Fatal(e)
		}
		store.Close()
		if store, e = OpenStore(dir); e != nil {
			t.Fatal(e)
		}
		var created int64
		store.QueryRow(`SELECT created FROM sessions WHERE hash='s'`).Scan(&created)
		c, e := store.Camera("c")
		if e != nil || c.AlertHours == nil || *c.AlertHours != 24 || time.Now().Unix()-created > 60 {
			t.Fatal("columns", c.AlertHours, created, e)
		}
		store.QueryRow(`SELECT payload FROM settings`).Scan(&payload)
		plain, e := store.settingsPayload(payload)
		values := map[string]json.RawMessage{}
		if e != nil || json.Unmarshal([]byte(plain), &values) != nil || string(values["cacheMB"]) != "64" {
			t.Fatal("settings", plain, e)
		}
		if _, ok := values["sessionMinutes"]; ok != kept {
			t.Fatal("stored duration", minutes, plain)
		}
		store.Close()
		backup, e := sql.Open("sqlite", filepath.Join(dir, "viewer-before-v8.db"))
		if e != nil {
			t.Fatal(e)
		}
		var version int
		backup.QueryRow(`PRAGMA user_version`).Scan(&version)
		backup.Close()
		info, e := os.Stat(filepath.Join(dir, "viewer-before-v8.db"))
		if e != nil || version != 7 || info.Mode().Perm() != 0600 {
			t.Fatal("backup", version, e)
		}
	}
}
