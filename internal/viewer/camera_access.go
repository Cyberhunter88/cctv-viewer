package viewer

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
)

// cameraAccess is the set of cameras a session may see.
type cameraAccess struct {
	all bool
	ids map[string]bool
}

func (c cameraAccess) allows(id string) bool { return c.all || c.ids[id] }

func (c cameraAccess) filter(cams []Camera) []Camera {
	if c.all {
		return cams
	}
	out := []Camera{}
	for _, camera := range cams {
		if c.ids[camera.ID] {
			out = append(out, camera)
		}
	}
	return out
}

// list returns the camera IDs as a JSON array for json_each.
func (c cameraAccess) list() string {
	ids := make([]string, 0, len(c.ids))
	for id := range c.ids {
		ids = append(ids, id)
	}
	b, _ := json.Marshal(ids)
	return string(b)
}

// scan removes other cameras from the scan status. Warnings are free text with
// camera names and folder paths, so a restricted session gets none of them.
func (c cameraAccess) scan(s ScanStatus) ScanStatus {
	if c.all {
		return s
	}
	cameras, queue := []CameraScanStatus{}, []QueuedScan{}
	s.Active, s.Warnings = []string{}, []string{}
	for _, camera := range s.Cameras {
		if !c.ids[camera.ID] {
			continue
		}
		cameras = append(cameras, camera)
		if camera.State == "running" {
			s.Active = append(s.Active, camera.Name)
		}
	}
	for _, job := range s.Queue {
		if job.Camera == "" || c.ids[job.Camera] {
			queue = append(queue, job)
		}
	}
	s.Cameras, s.Queue, s.Camera = cameras, queue, strings.Join(s.Active, " · ")
	return s
}

// cameraAccess evaluates the rules on every request, so changes apply at once.
// Administrators and accounts without a rule see every camera. An SSO account
// sees the cameras of all its groups that have a rule.
func (a *App) cameraAccess(ctx context.Context, s Session) (cameraAccess, error) {
	if s.Role == "admin" {
		return cameraAccess{all: true}, nil
	}
	kind, principals := "local", []string{s.Subject}
	if s.Kind == "oidc" {
		kind, principals = "group", append([]string{}, s.Groups...)
	}
	names, e := json.Marshal(principals)
	if e != nil {
		return cameraAccess{}, e
	}
	// The rule row remains when its last camera is deleted. Without it, "no camera"
	// would turn into "every camera".
	rows, e := a.db.reader().QueryContext(ctx, `SELECT a.camera_id FROM camera_restrictions r LEFT JOIN camera_access a ON a.kind=r.kind AND a.principal=r.principal WHERE r.kind=? AND r.principal IN (SELECT value FROM json_each(?))`, kind, string(names))
	if e != nil {
		return cameraAccess{}, e
	}
	defer rows.Close()
	out := cameraAccess{all: true, ids: map[string]bool{}}
	for rows.Next() {
		var id sql.NullString
		if e = rows.Scan(&id); e != nil {
			return cameraAccess{}, e
		}
		out.all = false
		if id.Valid {
			out.ids[id.String] = true
		}
	}
	if e = rows.Err(); e != nil {
		return cameraAccess{}, e
	}
	return out, nil
}

func (a *App) sessionCameras(r *http.Request) (cameraAccess, error) {
	s, ok := r.Context().Value(sessionKey).(Session)
	if !ok {
		return cameraAccess{}, errors.New("Anmeldung erforderlich")
	}
	return a.cameraAccess(r.Context(), s)
}

func (a *App) visibleScanStatus(w http.ResponseWriter, r *http.Request) {
	access, e := a.sessionCameras(r)
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	jsonOut(w, 200, access.scan(a.scanStatus()))
}

// cameraRules returns the cameras per restricted account or group.
func (s *Store) cameraRules(ctx context.Context, kind string) (map[string][]string, error) {
	rows, e := s.reader().QueryContext(ctx, `SELECT r.principal,a.camera_id FROM camera_restrictions r LEFT JOIN camera_access a ON a.kind=r.kind AND a.principal=r.principal WHERE r.kind=? ORDER BY r.principal,a.camera_id`, kind)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := map[string][]string{}
	for rows.Next() {
		var principal string
		var id sql.NullString
		if e = rows.Scan(&principal, &id); e != nil {
			return nil, e
		}
		if out[principal] == nil {
			out[principal] = []string{}
		}
		if id.Valid {
			out[principal] = append(out[principal], id.String)
		}
	}
	return out, rows.Err()
}

var errUnknownCamera = errors.New("Kamera nicht gefunden")

// setCameraRule replaces the rule of one account or group.
func setCameraRule(tx *sql.Tx, kind, principal string, restricted bool, cameras []string) error {
	for _, table := range []string{"camera_access", "camera_restrictions"} {
		if _, e := tx.Exec(`DELETE FROM `+table+` WHERE kind=? AND principal=?`, kind, principal); e != nil {
			return e
		}
	}
	if !restricted {
		return nil
	}
	if _, e := tx.Exec(`INSERT INTO camera_restrictions(kind,principal) VALUES(?,?)`, kind, principal); e != nil {
		return e
	}
	for _, id := range cameras {
		var known bool
		if e := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM cameras WHERE id=?)`, id).Scan(&known); e != nil {
			return e
		}
		if !known {
			return errUnknownCamera
		}
		if _, e := tx.Exec(`INSERT OR IGNORE INTO camera_access(kind,principal,camera_id) VALUES(?,?,?)`, kind, principal, id); e != nil {
			return e
		}
	}
	return nil
}

type cameraGroup struct {
	Group   string   `json:"group"`
	Cameras []string `json:"cameras"`
}

func (a *App) cameraGroups(w http.ResponseWriter, r *http.Request) {
	rules, e := a.db.cameraRules(r.Context(), "group")
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	out := []cameraGroup{}
	for group, cameras := range rules {
		out = append(out, cameraGroup{group, cameras})
	}
	slices.SortFunc(out, func(a, b cameraGroup) int { return strings.Compare(a.Group, b.Group) })
	jsonOut(w, 200, map[string]any{"groups": out})
}

// saveCameraGroups replaces all group rules.
func (a *App) saveCameraGroups(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Groups []cameraGroup `json:"groups"`
	}
	if !decodeLimit(w, r, &in, 256*1024) {
		return
	}
	if in.Groups == nil || len(in.Groups) > 100 {
		fail(w, 400, "Höchstens 100 Gruppen angeben")
		return
	}
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		fail(w, 500, "Speichern fehlgeschlagen")
		return
	}
	defer tx.Rollback()
	for _, table := range []string{"camera_access", "camera_restrictions"} {
		if _, e = tx.Exec(`DELETE FROM ` + table + ` WHERE kind='group'`); e != nil {
			fail(w, 500, "Speichern fehlgeschlagen")
			return
		}
	}
	seen := map[string]bool{}
	for _, rule := range in.Groups {
		group := strings.TrimSpace(rule.Group)
		if group == "" || len(group) > 200 || seen[group] {
			fail(w, 400, "Gruppenname fehlt, ist zu lang oder doppelt")
			return
		}
		seen[group] = true
		if e = setCameraRule(tx, "group", group, true, rule.Cameras); e != nil {
			if errors.Is(e, errUnknownCamera) {
				fail(w, 400, e.Error())
			} else {
				fail(w, 500, "Speichern fehlgeschlagen")
			}
			return
		}
	}
	if e = tx.Commit(); e != nil {
		fail(w, 500, "Speichern fehlgeschlagen")
		return
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
}
