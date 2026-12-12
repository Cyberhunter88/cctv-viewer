package viewer

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

func TestOIDCAndroidAppReturn(t *testing.T) {
	a := testApp(t)
	a.verifier = &oidc.IDTokenVerifier{}
	a.oauth = oauth2.Config{ClientID: "cctv", Endpoint: oauth2.Endpoint{AuthURL: "https://idp.example/authorize"}}
	get := func(target string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", target, nil)
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, r)
		return w
	}
	stateOf := func(w *httptest.ResponseRecorder) string {
		location, e := url.Parse(w.Header().Get("Location"))
		if w.Code != 302 || e != nil {
			t.Fatal(w.Code, w.Body.String(), e)
		}
		return location.Query().Get("state")
	}
	if state := stateOf(get("/auth/oidc")); strings.HasPrefix(state, androidStatePrefix) {
		t.Fatal("browser flow must not return to the app")
	}
	state := stateOf(get("/auth/oidc?app=android"))
	if !strings.HasPrefix(state, androidStatePrefix) {
		t.Fatal("app flow is not marked", state)
	}

	// The system browser has no flow cookie: it only links back and leaves the flow unused.
	w := get("/auth/oidc/callback?code=" + url.QueryEscape(`x";end"><script>`) + "&state=" + url.QueryEscape(state))
	body := w.Body.String()
	if w.Code != 200 || !strings.Contains(body, "intent://oidc/callback?code=") || !strings.Contains(body, "package=io.github.cyberhunter88.cctvviewer;end") {
		t.Fatal(w.Code, body)
	}
	if strings.Contains(body, `"><script>`) || len(w.Result().Cookies()) != 0 {
		t.Fatal("unsafe return page", body, w.Result().Cookies())
	}
	var flows int
	if e := a.db.QueryRow(`SELECT COUNT(*) FROM oidc_flows WHERE hash=?`, digest(state)).Scan(&flows); e != nil || flows != 1 {
		t.Fatal("flow must stay usable for the app", flows, e)
	}

	// A foreign cookie or an ordinary browser flow is still rejected.
	if w = get("/auth/oidc/callback?code=x&state="+url.QueryEscape(state), &http.Cookie{Name: "ctv_oidc", Value: "other"}); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if w = get("/auth/oidc/callback?code=x&state=browser"); w.Code != 400 {
		t.Fatal(w.Code)
	}
}
