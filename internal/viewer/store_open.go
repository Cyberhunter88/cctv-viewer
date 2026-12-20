package viewer

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

func OpenStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(dir, "viewer.db"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = file.Chmod(0600); err != nil {
		file.Close()
		return nil, err
	}
	st, statErr := file.Stat()
	if statErr != nil {
		file.Close()
		return nil, statErr
	}
	fresh := st.Size() == 0
	file.Close()
	db, err := sql.Open("sqlite", filepath.Join(dir, "viewer.db"))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	var version int
	if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		db.Close()
		return nil, err
	}
	if version > 8 {
		db.Close()
		return nil, errors.New("Datenbankschema neuer als diese Anwendung")
	}
	// Keep one standalone copy before each schema step that rewrites data or that
	// older releases refuse.
	for _, step := range []int{4, 5, 8} {
		if !fresh && version < step {
			if err = backupBeforeVersion(db, dir, step); err != nil {
				db.Close()
				return nil, err
			}
		}
	}
	// WAL with synchronous=NORMAL stays consistent after a crash; only the most
	// recent commits can be lost, and the index is rebuilt from the recordings.
	_, err = db.Exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS cameras(id TEXT PRIMARY KEY,name TEXT NOT NULL,folder TEXT NOT NULL,pattern TEXT NOT NULL,timezone TEXT NOT NULL,offset INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS recordings(id TEXT PRIMARY KEY,camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,path TEXT NOT NULL,start REAL NOT NULL,duration REAL NOT NULL,codec TEXT NOT NULL,size INTEGER NOT NULL,mod INTEGER NOT NULL,UNIQUE(camera_id,path));
 CREATE INDEX IF NOT EXISTS recordings_time ON recordings(camera_id,start);
 CREATE TABLE IF NOT EXISTS camera_scans(camera_id TEXT PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,attempt INTEGER NOT NULL,success INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS admins(username TEXT PRIMARY KEY,hash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,subject TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,kind TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS user_preferences(owner TEXT PRIMARY KEY,payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS oidc_flows(hash TEXT PRIMARY KEY,nonce TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL);
`)
	if err != nil {
		db.Close()
		return nil, err
	}
	// Additive migrations preserve existing accounts and cameras.
	for _, migration := range []struct{ table, column, ddl string }{
		{"cameras", "view_mode", "ALTER TABLE cameras ADD COLUMN view_mode TEXT NOT NULL DEFAULT 'single'"},
		{"cameras", "wide_marker", "ALTER TABLE cameras ADD COLUMN wide_marker TEXT NOT NULL DEFAULT '_00_'"},
		{"cameras", "zoom_marker", "ALTER TABLE cameras ADD COLUMN zoom_marker TEXT NOT NULL DEFAULT '_01_'"},
		{"cameras", "zoom_offset", "ALTER TABLE cameras ADD COLUMN zoom_offset REAL NOT NULL DEFAULT 0"},
		{"cameras", "supports_zoom", "ALTER TABLE cameras ADD COLUMN supports_zoom INTEGER NOT NULL DEFAULT 1"},
		{"camera_scans", "complete", "ALTER TABLE camera_scans ADD COLUMN complete INTEGER NOT NULL DEFAULT 0"},
		{"cameras", "format", "ALTER TABLE cameras ADD COLUMN format TEXT NOT NULL DEFAULT 'custom'"},
		{"cameras", "prefix", "ALTER TABLE cameras ADD COLUMN prefix TEXT NOT NULL DEFAULT ''"},
		{"cameras", "indexing_mode", "ALTER TABLE cameras ADD COLUMN indexing_mode TEXT NOT NULL DEFAULT 'partitioned'"},
		{"cameras", "directory_pattern", "ALTER TABLE cameras ADD COLUMN directory_pattern TEXT NOT NULL DEFAULT '{YYYY}/{MM}/{DD}'"},
		{"recordings", "filename", "ALTER TABLE recordings ADD COLUMN filename TEXT NOT NULL DEFAULT ''"},
		{"recordings", "settled", "ALTER TABLE recordings ADD COLUMN settled INTEGER NOT NULL DEFAULT 0"},
		{"admins", "role", "ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'"},
		{"admins", "disabled", "ALTER TABLE admins ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0"},
		{"admins", "totp_secret", "ALTER TABLE admins ADD COLUMN totp_secret TEXT NOT NULL DEFAULT ''"},
		{"admins", "totp_enabled", "ALTER TABLE admins ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0"},
		{"sessions", "created", "ALTER TABLE sessions ADD COLUMN created INTEGER NOT NULL DEFAULT 0"},
		{"sessions", "group_list", "ALTER TABLE sessions ADD COLUMN group_list TEXT NOT NULL DEFAULT '[]'"},
		{"cameras", "alert_hours", "ALTER TABLE cameras ADD COLUMN alert_hours INTEGER NOT NULL DEFAULT 24"},
		{"admins", "totp_step", "ALTER TABLE admins ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0"},
	} {
		rows, e := db.Query("PRAGMA table_info(" + migration.table + ")")
		if e != nil {
			db.Close()
			return nil, e
		}
		found := false
		for rows.Next() {
			var cid, notnull, pk int
			var name, typ string
			var def any
			if e = rows.Scan(&cid, &name, &typ, &notnull, &def, &pk); e != nil {
				rows.Close()
				db.Close()
				return nil, e
			}
			found = found || name == migration.column
		}
		rows.Close()
		if !found {
			if _, e = db.Exec(migration.ddl); e != nil {
				db.Close()
				return nil, e
			}
		}
	}
	if _, err = db.Exec(`CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS camera_days(camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,date TEXT NOT NULL,checked INTEGER NOT NULL,complete INTEGER NOT NULL,PRIMARY KEY(camera_id,date));

CREATE TABLE IF NOT EXISTS scan_schedule(camera_id TEXT PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,next_run INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS scan_jobs(id TEXT PRIMARY KEY, payload TEXT NOT NULL, queued_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS scan_history(id TEXT PRIMARY KEY, camera_id TEXT NOT NULL, camera_name TEXT NOT NULL, scan_date TEXT NOT NULL, manual INTEGER NOT NULL, finished INTEGER NOT NULL, state TEXT NOT NULL, inspected INTEGER NOT NULL, added INTEGER NOT NULL, changed INTEGER NOT NULL, skipped INTEGER NOT NULL, warnings TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS scan_history_recent ON scan_history(finished DESC);
 DROP INDEX IF EXISTS recordings_path;
 CREATE INDEX IF NOT EXISTS recordings_start ON recordings(start);
`); err != nil {
		db.Close()
		return nil, err
	}
	if !fresh && version < 4 && os.Getenv("CTV_MAX_TRANSCODERS") == "" {
		if _, err = db.Exec(`INSERT INTO settings(id,version,payload) VALUES(1,1,'{"maxTranscoders":1}') ON CONFLICT(id) DO UPDATE SET payload=json_set(payload,'$.maxTranscoders',COALESCE(json_extract(payload,'$.maxTranscoders'),1))`); err != nil {
			db.Close()
			return nil, err
		}
	}
	if version < 4 {
		for {
			rows, e := db.Query(`SELECT id,path FROM recordings WHERE filename='' ORDER BY id LIMIT 1000`)
			if e != nil {
				db.Close()
				return nil, e
			}
			type entry struct{ id, path string }
			batch := []entry{}
			for rows.Next() {
				var item entry
				if e = rows.Scan(&item.id, &item.path); e != nil {
					rows.Close()
					db.Close()
					return nil, e
				}
				batch = append(batch, item)
			}
			e = rows.Err()
			rows.Close()
			if e != nil {
				db.Close()
				return nil, e
			}
			if len(batch) == 0 {
				break
			}
			tx, e := db.Begin()
			if e != nil {
				db.Close()
				return nil, e
			}
			for _, item := range batch {
				if _, e = tx.Exec(`UPDATE recordings SET filename=? WHERE id=?`, filepath.Base(item.path), item.id); e != nil {
					tx.Rollback()
					db.Close()
					return nil, e
				}
			}
			if e = tx.Commit(); e != nil {
				db.Close()
				return nil, e
			}
		}
	}

	if _, err = db.Exec(`BEGIN;
	 CREATE TABLE IF NOT EXISTS camera_live(camera_id TEXT PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,payload TEXT NOT NULL);
	 CREATE TABLE IF NOT EXISTS live_share(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);
	 CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,ip TEXT NOT NULL,ok INTEGER NOT NULL);
	 CREATE INDEX IF NOT EXISTS audit_log_ts ON audit_log(ts);
	 CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS oidc_refresh(hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,token TEXT NOT NULL,checked INTEGER NOT NULL);
	 CREATE TABLE IF NOT EXISTS camera_restrictions(kind TEXT NOT NULL,principal TEXT NOT NULL,PRIMARY KEY(kind,principal));
	 CREATE TABLE IF NOT EXISTS camera_access(kind TEXT NOT NULL,principal TEXT NOT NULL,camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,PRIMARY KEY(kind,principal,camera_id));
	 UPDATE sessions SET created=unixepoch() WHERE created=0;
	 COMMIT;`); err != nil {
		db.Close()
		return nil, err
	}
	s := &Store{DB: db}
	if err = s.initializeSecrets(dir); err != nil {
		db.Close()
		return nil, err
	}
	if !fresh && version < 8 {
		if err = s.dropFormerSessionDefault(); err != nil {
			db.Close()
			return nil, err
		}
	}
	// The version is written last, so an interrupted upgrade starts over.
	if _, err = db.Exec(`PRAGMA user_version=8`); err != nil {
		db.Close()
		return nil, err
	}
	absolute, pathErr := filepath.Abs(filepath.Join(dir, "viewer.db"))
	if pathErr != nil {
		db.Close()
		return nil, pathErr
	}
	if s.read, err = openReadPool(absolute); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

// backupBeforeVersion writes viewer-before-v<step>.db once. VACUUM INTO includes
// committed WAL pages and produces a standalone rollback copy.
func backupBeforeVersion(db *sql.DB, dir string, step int) error {
	backup := filepath.Join(dir, fmt.Sprintf("viewer-before-v%d.db", step))
	if _, err := os.Stat(backup); !os.IsNotExist(err) {
		return err
	}
	if _, err := db.Exec("VACUUM INTO ?", backup); err != nil {
		return err
	}
	return os.Chmod(backup, 0600)
}

// dropFormerSessionDefault removes a stored session duration of 480 minutes. The
// settings form used to save every field, so this value is almost always the former
// default and would keep the eight-hour sign-in alive. Other durations stay.
func (s *Store) dropFormerSessionDefault() error {
	var payload string
	err := s.QueryRow(`SELECT payload FROM settings WHERE id=1`).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if payload, err = s.settingsPayload(payload); err != nil {
		return err
	}
	values := map[string]json.RawMessage{}
	if err = json.Unmarshal([]byte(payload), &values); err != nil {
		return err
	}
	if string(values["sessionMinutes"]) != "480" {
		return nil
	}
	delete(values, "sessionMinutes")
	plain, err := json.Marshal(values)
	if err != nil {
		return err
	}
	sealed, err := s.sealSettings(string(plain))
	if err != nil {
		return err
	}
	_, err = s.Exec(`UPDATE settings SET payload=? WHERE id=1`, sealed)
	return err
}
