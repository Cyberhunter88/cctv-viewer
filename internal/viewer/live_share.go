package viewer

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type liveShareSettings struct {
	Enabled   bool   `json:"enabled"`
	Username  string `json:"username"`
	Password  string `json:"-"`
	ServerURL string `json:"serverUrl"`
}

func (s *Store) liveShare() (liveShareSettings, error) {
	var payload string
	e := s.reader().QueryRow(`SELECT payload FROM live_share WHERE id=1`).Scan(&payload)
	if errors.Is(e, sql.ErrNoRows) {
		return liveShareSettings{Username: "homeassistant"}, nil
	}
	if e != nil {
		return liveShareSettings{}, e
	}
	payload, e = s.openSecret(payload, secretScope("live_share", "1", "payload"))
	if e != nil {
		return liveShareSettings{}, e
	}
	var stored struct {
		Enabled   bool   `json:"enabled"`
		Username  string `json:"username"`
		Secret    string `json:"secret"`
		ServerURL string `json:"serverUrl"`
	}
	e = json.Unmarshal([]byte(payload), &stored)
	return liveShareSettings{Enabled: stored.Enabled, Username: stored.Username, Password: stored.Secret, ServerURL: stored.ServerURL}, e
}
func validShareServerURL(raw string) bool {
	if raw == "" {
		return true
	}
	if len(raw) > 255 || strings.ContainsAny(raw, "\r\n\x00 \t?#") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "rtsp" && u.Scheme != "rtsps" || u.User != nil || u.Hostname() == "" || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return false
	}
	port, err := strconv.Atoi(u.Port())
	return err == nil && port >= 1 && port <= 65535
}
func (a *App) liveShare(w http.ResponseWriter, r *http.Request) {
	settings, e := a.db.liveShare()
	if e != nil {
		fail(w, 500, "Freigabe nicht lesbar")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	var generated string
	if r.Method == http.MethodPut {
		var in struct {
			Enabled       bool    `json:"enabled"`
			ResetPassword bool    `json:"resetPassword"`
			ServerURL     *string `json:"serverUrl"`
		}
		if !decode(w, r, &in) {
			return
		}
		if in.ServerURL != nil {
			settings.ServerURL = strings.TrimSpace(*in.ServerURL)
			if !validShareServerURL(settings.ServerURL) {
				fail(w, 400, "RTSP-Serveradresse muss rtsp://Host:Port oder rtsps://Host:Port ohne Pfad oder Zugangsdaten sein")
				return
			}
		}
		reload := settings.Enabled != in.Enabled || in.ResetPassword || settings.Password == ""
		settings.Enabled = in.Enabled
		if in.ResetPassword || settings.Password == "" {
			generated = token()
			settings.Password = generated
		}
		payload, _ := json.Marshal(map[string]any{"enabled": settings.Enabled, "username": settings.Username, "secret": settings.Password, "serverUrl": settings.ServerURL})
		sealed, sealErr := a.db.sealSecret(string(payload), secretScope("live_share", "1", "payload"))
		if sealErr != nil {
			fail(w, 500, "Freigabe nicht gespeichert")
			return
		}
		if _, e = a.db.Exec(`INSERT INTO live_share(id,payload) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`, sealed); e != nil {
			fail(w, 500, "Freigabe nicht gespeichert")
			return
		}
		if reload {
			a.live.reloadGateway()
		}
	}
	address := a.config().LiveRTSPAddress
	if address == "" {
		address = "127.0.0.1:8554"
	}
	a.live.mu.Lock()
	listening := a.live.gateway != nil
	a.live.mu.Unlock()
	jsonOut(w, 200, map[string]any{"enabled": settings.Enabled, "username": settings.Username, "password": generated, "hasPassword": settings.Password != "", "address": address, "listening": listening, "serverUrl": settings.ServerURL, "secure": a.config().LiveRTSPSCert != ""})
}
