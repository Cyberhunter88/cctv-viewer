package viewer

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	jose "github.com/go-jose/go-jose/v4"
)

// refreshProvider is an identity provider whose answer to a refresh can be changed per case.
type refreshProvider struct {
	mu       sync.Mutex
	groups   []string
	subject  string
	status   int  // non-zero: answer the refresh with this HTTP status
	userinfo bool // answer without an ID token, so the role comes from the userinfo endpoint
	rotated  int
	refresh  []string
}

func newRefreshProvider(t *testing.T, a *App) (*refreshProvider, context.Context, func()) {
	t.Helper()
	key, e := rsa.GenerateKey(rand.Reader, 2048)
	if e != nil {
		t.Fatal(e)
	}
	signer, e := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, (&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", "test-key"))
	if e != nil {
		t.Fatal(e)
	}
	p := &refreshProvider{groups: []string{"cctv-viewers"}, subject: "user-123"}
	var issuer string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		defer p.mu.Unlock()
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			jsonOut(w, 200, map[string]any{"issuer": issuer, "authorization_endpoint": issuer + "/authorize", "token_endpoint": issuer + "/token", "userinfo_endpoint": issuer + "/userinfo", "jwks_uri": issuer + "/keys", "response_types_supported": []string{"code"}, "subject_types_supported": []string{"public"}, "id_token_signing_alg_values_supported": []string{"RS256"}})
		case "/keys":
			jsonOut(w, 200, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, KeyID: "test-key", Algorithm: "RS256", Use: "sig"}}})
		case "/userinfo":
			if r.Header.Get("Authorization") != "Bearer fresh-access" {
				http.Error(w, "unauthorized", 401)
				return
			}
			jsonOut(w, 200, map[string]any{"sub": p.subject, "groups": p.groups})
		case "/token":
			r.ParseForm()
			p.refresh = append(p.refresh, r.Form.Get("refresh_token"))
			if r.Form.Get("grant_type") != "refresh_token" {
				http.Error(w, "unsupported", 400)
				return
			}
			if p.status != 0 {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(p.status)
				w.Write([]byte(`{"error":"invalid_grant"}`))
				return
			}
			p.rotated++
			answer := map[string]any{"access_token": "fresh-access", "token_type": "Bearer", "expires_in": 300, "refresh_token": "rotated-" + string(rune('0'+p.rotated))}
			if !p.userinfo {
				claims := map[string]any{"iss": issuer, "sub": p.subject, "aud": "cctv", "exp": time.Now().Add(time.Hour).Unix(), "iat": time.Now().Unix(), "groups": p.groups}
				payload, _ := json.Marshal(claims)
				signed, _ := signer.Sign(payload)
				jwt, _ := signed.CompactSerialize()
				answer["id_token"] = jwt
			}
			jsonOut(w, 200, answer)
		default:
			http.NotFound(w, r)
		}
	}))
	issuer = server.URL
	a.cfg.OIDCIssuer = issuer
	a.cfg.OIDCClientID = "cctv"
	a.cfg.OIDCSecret = "secret"
	a.cfg.OIDCGroupClaim = "groups"
	a.cfg.AllowedGroups = []string{"cctv-viewers"}
	a.cfg.AdminGroups = []string{"cctv-admin"}
	ctx := oidc.ClientContext(context.Background(), server.Client())
	if e = a.initOIDC(ctx); e != nil {
		t.Fatal(e)
	}
	return p, ctx, server.Close
}

func TestOIDCSessionsFollowTheProvider(t *testing.T) {
	a := testApp(t)
	p, ctx, closeProvider := newRefreshProvider(t, a)
	defer closeProvider()
	signIn := func(refresh string) *http.Cookie {
		t.Helper()
		cookie, _ := accessCookie(t, a, Session{Subject: a.config().OIDCIssuer + "\x00user-123", Name: "OIDC Nutzer", Role: "viewer", Kind: "oidc", Groups: []string{"cctv-viewers"}, refresh: refresh})
		return cookie
	}
	session := func(cookie *http.Cookie) (Session, bool) {
		t.Helper()
		w := request(a, "GET", "/api/session", nil, cookie, "")
		var s Session
		json.Unmarshal(w.Body.Bytes(), &s)
		return s, w.Code == 200
	}
	due := func() {
		t.Helper()
		if _, e := a.db.Exec(`UPDATE oidc_refresh SET checked=0`); e != nil {
			t.Fatal(e)
		}
	}
	recheck := func() { t.Helper(); a.recheckDueOIDCSessions(ctx, time.Now()) }

	cookie := signIn("initial")
	var stored string
	if e := a.db.QueryRow(`SELECT token FROM oidc_refresh`).Scan(&stored); e != nil || !strings.HasPrefix(stored, secretPrefix) || strings.Contains(stored, "initial") {
		t.Fatal("refresh token not stored encrypted", e)
	}
	// Not due yet: the provider is not asked.
	recheck()
	if len(p.refresh) != 0 {
		t.Fatal("recheck before the interval", p.refresh)
	}
	// A new admin group raises the role; the rotated refresh token replaces the old one.
	p.groups = []string{"cctv-viewers", "cctv-admin"}
	due()
	recheck()
	if s, ok := session(cookie); !ok || s.Role != "admin" {
		t.Fatal("role not raised", s, ok)
	}
	due()
	recheck()
	if p.refresh[0] != "initial" || p.refresh[1] != "rotated-1" {
		t.Fatal("rotated refresh token not used", p.refresh)
	}
	// Without an ID token in the refresh answer, the userinfo endpoint decides.
	p.userinfo, p.groups = true, []string{"cctv-viewers"}
	due()
	recheck()
	if s, ok := session(cookie); !ok || s.Role != "viewer" {
		t.Fatal("role not lowered through userinfo", s, ok)
	}
	p.userinfo = false
	// An outage keeps the session and tries again a minute later.
	p.status = http.StatusServiceUnavailable
	due()
	recheck()
	if _, ok := session(cookie); !ok {
		t.Fatal("outage ended the session")
	}
	var checked int64
	a.db.QueryRow(`SELECT checked FROM oidc_refresh`).Scan(&checked)
	if retry := time.Unix(checked, 0).Add(oidcRecheckInterval); retry.Before(time.Now()) || retry.After(time.Now().Add(2*oidcRetryDelay)) {
		t.Fatal("retry not scheduled soon", time.Until(retry))
	}
	p.status = 0
	// A removed group ends the session and its stored token.
	p.groups = []string{"other"}
	due()
	recheck()
	if _, ok := session(cookie); ok {
		t.Fatal("session kept without access")
	}
	var left int
	a.db.QueryRow(`SELECT COUNT(*) FROM oidc_refresh`).Scan(&left)
	if left != 0 {
		t.Fatal("refresh token kept after the session ended", left)
	}
	// A refused refresh, for example a deleted account, ends the session.
	p.groups = []string{"cctv-viewers"}
	cookie = signIn("second")
	p.status = http.StatusBadRequest
	due()
	recheck()
	if _, ok := session(cookie); ok {
		t.Fatal("session kept after a refused refresh")
	}
	p.status = 0
	// Another subject behind the same refresh token ends the session.
	cookie = signIn("third")
	p.subject = "someone-else"
	due()
	recheck()
	if _, ok := session(cookie); ok {
		t.Fatal("session kept for another subject")
	}
	p.subject = "user-123"
	// Without a refresh token the session cannot be rechecked and ends after an hour.
	young, old := signIn(""), signIn("")
	if _, e := a.db.Exec(`UPDATE sessions SET created=? WHERE hash=?`, time.Now().Add(-oidcUncheckedLifetime-time.Minute).Unix(), digest(old.Value)); e != nil {
		t.Fatal(e)
	}
	recheck()
	if _, ok := session(young); !ok {
		t.Fatal("recent session without refresh token ended")
	}
	if _, ok := session(old); ok {
		t.Fatal("old session without refresh token kept")
	}
	var audits int
	a.db.QueryRow(`SELECT COUNT(*) FROM audit_log WHERE action='session.oidc.end'`).Scan(&audits)
	if audits != 3 {
		t.Fatal("ended sessions not audited", audits)
	}
}
