package viewer

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

func (a *App) initOIDC(ctx context.Context) error {
	if a.config().OIDCIssuer == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	provider, e := oidc.NewProvider(ctx, a.config().OIDCIssuer)
	if e != nil {
		return fmt.Errorf("OIDC Discovery: %w", e)
	}
	var discovery struct {
		JWKS string `json:"jwks_uri"`
	}
	if e = provider.Claims(&discovery); e != nil {
		return e
	}
	for _, endpoint := range []string{provider.Endpoint().AuthURL, provider.Endpoint().TokenURL, discovery.JWKS} {
		u, e := url.Parse(endpoint)
		if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
			return errors.New("OIDC-Endpunkte müssen HTTPS verwenden")
		}
	}
	a.verifier = provider.Verifier(&oidc.Config{ClientID: a.config().OIDCClientID})
	a.provider = provider
	a.oauth = oauth2.Config{ClientID: a.config().OIDCClientID, ClientSecret: a.config().OIDCSecret, Endpoint: provider.Endpoint(), RedirectURL: a.config().BaseURL + "/auth/oidc/callback", Scopes: []string{oidc.ScopeOpenID, "profile", "groups"}}
	return nil
}
func (a *App) oidcStart(w http.ResponseWriter, r *http.Request) {
	a.authMu.RLock()
	defer a.authMu.RUnlock()
	if a.verifier == nil {
		fail(w, 503, "OIDC nicht verfügbar")
		return
	}
	if !a.limits.allow(a.clientIP(r)) {
		fail(w, 429, "Zu viele Anmeldeversuche")
		return
	}
	state, nonce, verifier := token(), token(), oauth2.GenerateVerifier()
	if r.URL.Query().Get("app") == "android" {
		state = androidStatePrefix + state
	}
	a.db.Cleanup(r.Context())
	sealedNonce, e := a.db.sealSecret(nonce, secretScope("oidc_flows", digest(state), "nonce"))
	if e != nil {
		fail(w, 500, "Anmeldung fehlgeschlagen")
		return
	}
	sealedVerifier, e := a.db.sealSecret(verifier, secretScope("oidc_flows", digest(state), "verifier"))
	if e != nil {
		fail(w, 500, "Anmeldung fehlgeschlagen")
		return
	}
	_, e = a.db.ExecContext(r.Context(), `INSERT INTO oidc_flows VALUES(?,?,?,?)`, digest(state), sealedNonce, sealedVerifier, time.Now().Add(5*time.Minute).Unix())
	if e != nil {
		fail(w, 500, "Anmeldung fehlgeschlagen")
		return
	}
	a.cookie(w, a.oidcCookie(), state, 300)
	http.Redirect(w, r, a.oauth.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), http.StatusFound)
}
func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
func (a *App) oidcGroups(claims map[string]any) []string {
	var groups []string
	if raw, ok := claims[a.config().OIDCGroupClaim].([]any); ok {
		for _, v := range raw {
			if g, ok := v.(string); ok {
				groups = append(groups, g)
			}
		}
	}
	return groups
}
func (a *App) oidcRole(subject string, claims map[string]any) string {
	groups := a.oidcGroups(claims)
	admin := contains(a.config().AdminUsers, subject)
	allowed := contains(a.config().AllowedUsers, subject)
	for _, g := range groups {
		admin = admin || contains(a.config().AdminGroups, g)
		allowed = allowed || contains(a.config().AllowedGroups, g)
	}
	if admin {
		return "admin"
	}
	if allowed {
		return "viewer"
	}
	return ""
}
func (a *App) oidcCallback(w http.ResponseWriter, r *http.Request) {
	a.authMu.RLock()
	defer a.authMu.RUnlock()
	if a.verifier == nil {
		fail(w, 503, "OIDC nicht verfügbar")
		return
	}
	cookie, e := r.Cookie(a.oidcCookie())
	state := r.URL.Query().Get("state")
	if e != nil && strings.HasPrefix(state, androidStatePrefix) {
		oidcReturnToApp(w, r)
		return
	}
	if e != nil || state == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(state)) != 1 {
		fail(w, 400, "OIDC-Anfrage ungültig")
		return
	}
	a.cookie(w, a.oidcCookie(), "", -1)
	var nonce, verifier string
	e = a.db.QueryRowContext(r.Context(), `DELETE FROM oidc_flows WHERE hash=? AND expires>? RETURNING nonce,verifier`, digest(state), time.Now().Unix()).Scan(&nonce, &verifier)
	if e != nil {
		fail(w, 400, "Anmeldung abgelaufen oder bereits verwendet")
		return
	}
	nonce, e = a.db.openSecret(nonce, secretScope("oidc_flows", digest(state), "nonce"))
	if e != nil {
		fail(w, 400, "Anmeldung ungültig")
		return
	}
	verifier, e = a.db.openSecret(verifier, secretScope("oidc_flows", digest(state), "verifier"))
	if e != nil {
		fail(w, 400, "Anmeldung ungültig")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	tok, e := a.oauth.Exchange(ctx, r.URL.Query().Get("code"), oauth2.VerifierOption(verifier))
	if e != nil {
		fail(w, 401, "OIDC-Anmeldung fehlgeschlagen")
		return
	}
	raw, ok := tok.Extra("id_token").(string)
	if !ok {
		fail(w, 401, "ID-Token fehlt")
		return
	}
	id, e := a.verifier.Verify(ctx, raw)
	if e != nil || id.Nonce != nonce || id.Subject == "" {
		fail(w, 401, "ID-Token ungültig")
		return
	}
	claims := map[string]any{}
	if e = id.Claims(&claims); e != nil {
		fail(w, 401, "ID-Token ungültig")
		return
	}
	role := a.oidcRole(id.Subject, claims)
	if role == "" {
		a.recordAudit(r.Context(), id.Subject, "login.oidc", "", a.clientIP(r), false)
		fail(w, 403, "Dieses Konto ist nicht freigegeben")
		return
	}
	name, _ := claims["name"].(string)
	if name == "" {
		name = id.Subject
	}
	s := Session{Subject: a.config().OIDCIssuer + "\x00" + id.Subject, Name: name, Role: role, Kind: "oidc", Groups: a.oidcGroups(claims), refresh: tok.RefreshToken}
	if a.confirmOIDC != nil {
		if e = a.confirmOIDC(s); e != nil {
			fail(w, 403, e.Error())
			return
		}
		http.Redirect(w, r, "/?settings=confirmed", http.StatusSeeOther)
		return
	}
	if e = a.newSession(w, s); e != nil {
		fail(w, 500, "Anmeldung fehlgeschlagen")
		return
	}
	a.recordAudit(r.Context(), s.Name, "login.oidc", "", a.clientIP(r), true)
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

// The Android app signs in through the system browser so passkeys work, while the flow cookie
// stays in its WebView. The prefix marks those flows.
const androidStatePrefix = "android."

var appReturnPage = template.Must(template.New("app-return").Parse(`<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Anmeldung · CCTV Viewer</title>
    <script src="/theme.js"></script>
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <main class="login">
      <div class="login-panel">
        <div class="login-box">
          <h1>Anmeldung fortsetzen</h1>
          <a class="button primary" href="{{.}}">Zurück zur App</a>
        </div>
      </div>
    </main>
  </body>
</html>
`))

// oidcReturnToApp hands the provider response back to the app. It creates no session: only the
// app's WebView holds the flow cookie. The intent URL names the package so that no other app can
// receive the response through the same scheme.
func oidcReturnToApp(w http.ResponseWriter, r *http.Request) {
	query := url.Values{}
	for _, key := range []string{"code", "state", "error"} {
		if value := r.URL.Query().Get(key); value != "" {
			query.Set(key, value)
		}
	}
	target := "intent://oidc/callback?" + query.Encode() + "#Intent;scheme=cctvviewer;package=io.github.cyberhunter88.cctvviewer;end"
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = appReturnPage.Execute(w, template.URL(target))
}
func (a *App) oidcCookie() string {
	if a.testOIDC {
		return "ctv_oidc_test"
	}
	return "ctv_oidc"
}

// oidcFingerprint describes everything that decides who may sign in through SSO.
func oidcFingerprint(c Config) (string, error) {
	b, e := json.Marshal([]any{c.OIDCIssuer, c.OIDCClientID, c.OIDCSecret, c.OIDCGroupClaim, append([]string{}, c.AllowedUsers...), append([]string{}, c.AllowedGroups...), append([]string{}, c.AdminUsers...), append([]string{}, c.AdminGroups...)})
	return string(b), e
}

const oidcStateKey = "oidc"

func (s *Store) saveOIDCFingerprint(tx *sql.Tx, c Config) error {
	current, e := oidcFingerprint(c)
	if e != nil {
		return e
	}
	// The fingerprint contains the client secret and is stored encrypted.
	sealed, e := s.sealSecret(current, secretScope("app_state", oidcStateKey, "value"))
	if e != nil {
		return e
	}
	_, e = tx.Exec(`INSERT INTO app_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, oidcStateKey, sealed)
	return e
}

// reconcileOIDCSessions keeps SSO sessions across a restart. They end only when the
// SSO configuration changed while the server was down, for example in the environment:
// the role of a session was decided by the former rules.
func (a *App) reconcileOIDCSessions() error {
	current, e := oidcFingerprint(a.config())
	if e != nil {
		return e
	}
	var stored string
	e = a.db.QueryRow(`SELECT value FROM app_state WHERE key=?`, oidcStateKey).Scan(&stored)
	if e != nil && !errors.Is(e, sql.ErrNoRows) {
		return e
	}
	if e == nil {
		if stored, e = a.db.openSecret(stored, secretScope("app_state", oidcStateKey, "value")); e != nil {
			return e
		}
		if stored == current {
			return nil
		}
	}
	tx, e := a.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec(`DELETE FROM sessions WHERE kind='oidc'`); e != nil {
		return e
	}
	if e = a.db.saveOIDCFingerprint(tx, a.config()); e != nil {
		return e
	}
	return tx.Commit()
}
