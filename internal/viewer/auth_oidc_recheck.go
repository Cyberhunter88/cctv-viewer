package viewer

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"golang.org/x/oauth2"
)

const (
	// oidcRecheckInterval is how long a role removed at the identity provider may stay in effect.
	oidcRecheckInterval = 15 * time.Minute
	// oidcRetryDelay spaces attempts while the identity provider cannot be reached.
	oidcRetryDelay = time.Minute
	// oidcUncheckedLifetime ends sessions that cannot be rechecked because the identity
	// provider issued no refresh token.
	oidcUncheckedLifetime = time.Hour
)

// recheckOIDCSessions asks the identity provider again for the role of every SSO session, so a
// removed group or account ends or lowers it within oidcRecheckInterval instead of at its expiry.
func (a *App) recheckOIDCSessions() {
	defer a.work.Done()
	ticker := time.NewTicker(oidcRetryDelay)
	defer ticker.Stop()
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-ticker.C:
			a.recheckDueOIDCSessions(a.ctx, time.Now())
		}
	}
}

type dueOIDCSession struct {
	hash, subject, name, token string
}

func (a *App) recheckDueOIDCSessions(ctx context.Context, now time.Time) {
	a.authMu.RLock()
	enabled := a.verifier != nil
	a.authMu.RUnlock()
	if !enabled {
		return
	}
	if _, e := a.db.ExecContext(ctx, `DELETE FROM sessions WHERE kind='oidc' AND created<? AND hash NOT IN (SELECT hash FROM oidc_refresh)`, now.Add(-oidcUncheckedLifetime).Unix()); e != nil && ctx.Err() == nil {
		slog.Warn("SSO-Sitzungen ohne Refresh-Token nicht beendet", "error", e)
	}
	rows, e := a.db.QueryContext(ctx, `SELECT s.hash,s.subject,s.name,r.token FROM sessions s JOIN oidc_refresh r ON r.hash=s.hash WHERE s.kind='oidc' AND s.expires>? AND r.checked<=? ORDER BY r.checked LIMIT 50`, now.Unix(), now.Add(-oidcRecheckInterval).Unix())
	if e != nil {
		return
	}
	var due []dueOIDCSession
	for rows.Next() {
		var d dueOIDCSession
		if rows.Scan(&d.hash, &d.subject, &d.name, &d.token) == nil {
			due = append(due, d)
		}
	}
	rows.Close()
	for _, d := range due {
		if ctx.Err() != nil {
			return
		}
		a.recheckOIDCSession(ctx, now, d)
	}
}

// recheckOIDCSession refreshes the tokens of one session and applies the role they grant now.
// A refused refresh, another subject or a missing role ends the session. An unreachable
// identity provider keeps it and retries soon.
func (a *App) recheckOIDCSession(ctx context.Context, now time.Time, d dueOIDCSession) {
	// Copy the provider settings: holding authMu during network calls would stall every request
	// once a settings change waits for it.
	a.authMu.RLock()
	verifier, provider, config := a.verifier, a.provider, a.oauth
	a.authMu.RUnlock()
	if verifier == nil {
		return
	}
	retry := func(reason string, e error) {
		slog.Warn("SSO-Sitzung nicht geprüft", "reason", reason, "error", e)
		_, _ = a.db.ExecContext(ctx, `UPDATE oidc_refresh SET checked=? WHERE hash=?`, now.Add(oidcRetryDelay-oidcRecheckInterval).Unix(), d.hash)
	}
	end := func(reason string) {
		if _, e := a.db.ExecContext(ctx, `DELETE FROM sessions WHERE hash=?`, d.hash); e == nil {
			a.recordAudit(ctx, d.name, "session.oidc.end", reason, "", true)
		}
	}
	refresh, e := a.db.openSecret(d.token, secretScope("oidc_refresh", d.hash, "token"))
	if e != nil {
		end("Refresh-Token nicht lesbar")
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tok, e := config.TokenSource(ctx, &oauth2.Token{RefreshToken: refresh}).Token()
	// The provider refuses the grant (RFC 6749: 400, or 401 for the client). Its other errors
	// are outages and must not sign everybody out.
	var refused *oauth2.RetrieveError
	if errors.As(e, &refused) && refused.Response != nil && (refused.Response.StatusCode == 400 || refused.Response.StatusCode == 401) {
		end("Anbieter lehnt Verlängerung ab")
		return
	}
	if e != nil {
		retry("refresh failed", e)
		return
	}
	claims := map[string]any{}
	var subject string
	if raw, _ := tok.Extra("id_token").(string); raw != "" {
		id, e := verifier.Verify(ctx, raw)
		if e != nil {
			retry("id token invalid", e)
			return
		}
		if e = id.Claims(&claims); e != nil {
			retry("id token claims", e)
			return
		}
		subject = id.Subject
	} else if provider != nil {
		info, e := provider.UserInfo(ctx, oauth2.StaticTokenSource(tok))
		if e != nil {
			retry("userinfo failed", e)
			return
		}
		if e = info.Claims(&claims); e != nil {
			retry("userinfo claims", e)
			return
		}
		subject = info.Subject
	}
	if subject == "" || a.config().OIDCIssuer+"\x00"+subject != d.subject {
		end("Konto beim Anbieter geändert")
		return
	}
	role := a.oidcRole(subject, claims)
	if role == "" {
		end("Freigabe beim Anbieter entzogen")
		return
	}
	groups, e := json.Marshal(append([]string{}, a.oidcGroups(claims)...))
	if e != nil {
		return
	}
	if tok.RefreshToken != "" {
		refresh = tok.RefreshToken
	}
	sealed, e := a.db.sealSecret(refresh, secretScope("oidc_refresh", d.hash, "token"))
	if e != nil {
		return
	}
	tx, e := a.db.BeginTx(ctx, nil)
	if e != nil {
		return
	}
	defer tx.Rollback()
	if _, e = tx.Exec(`UPDATE sessions SET role=?,group_list=? WHERE hash=?`, role, string(groups), d.hash); e != nil {
		return
	}
	if _, e = tx.Exec(`UPDATE oidc_refresh SET token=?,checked=? WHERE hash=?`, sealed, now.Unix(), d.hash); e != nil {
		return
	}
	_ = tx.Commit()
}
