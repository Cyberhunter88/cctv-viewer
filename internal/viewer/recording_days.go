package viewer

import (
	"net/http"
	"time"
)

type recordingDay struct {
	Date  string `json:"date"`
	State string `json:"state"`
}

// recordingDays reports for each day of a month whether it has recordings. A day is
// "empty" only if it was read completely for every visible camera; otherwise it is
// "unknown". The request reads the index and never starts a scan.
func (a *App) recordingDays(w http.ResponseWriter, r *http.Request) {
	first, e := time.ParseInLocation("2006-01", r.URL.Query().Get("month"), mustBerlin())
	if e != nil || first.Year() < 1970 || first.Year() > 2200 {
		fail(w, 400, "Monat ungültig")
		return
	}
	access, e := a.sessionCameras(r)
	if e != nil {
		fail(w, 500, "Kamerarechte nicht lesbar")
		return
	}
	cams, e := a.db.CamerasContext(r.Context())
	if e != nil {
		fail(w, 500, "Index nicht lesbar")
		return
	}
	visible := cameraAccess{ids: map[string]bool{}}
	margin := 0.0
	for _, c := range access.filter(cams) {
		visible.ids[c.ID] = true
		margin = max(margin, c.ZoomOffset, -c.ZoomOffset)
	}
	ids := visible.list()
	next := first.AddDate(0, 1, 0)
	complete := map[string]int{}
	rows, e := a.db.reader().QueryContext(r.Context(), `SELECT date,COUNT(*) FROM camera_days WHERE complete=1 AND date>=? AND date<? AND camera_id IN (SELECT value FROM json_each(?)) GROUP BY date`, first.Format("2006-01-02"), next.Format("2006-01-02"), ids)
	if e != nil {
		fail(w, 500, "Index nicht lesbar")
		return
	}
	defer rows.Close()
	for rows.Next() {
		var date string
		var count int
		if e = rows.Scan(&date, &count); e != nil {
			break
		}
		complete[date] = count
	}
	if e != nil || rows.Err() != nil {
		fail(w, 500, "Index nicht lesbar")
		return
	}
	rows.Close()
	out := []recordingDay{}
	for day := first; day.Before(next); day = day.AddDate(0, 0, 1) {
		from, to := float64(day.Unix()), float64(day.AddDate(0, 0, 1).Unix())
		var recorded bool
		// The bounds on r.start let the index skip everything but the days around.
		if e = a.db.reader().QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM recordings r JOIN cameras c ON c.id=r.camera_id WHERE r.start<? AND r.start>? AND r.codec!='jpeg' AND r.camera_id IN (SELECT value FROM json_each(?)) AND `+correctedSearchStart+`<? AND `+correctedSearchStart+`+r.duration>?)`, to+margin, from-margin-maxRecordingSeconds, ids, to, from).Scan(&recorded); e != nil {
			fail(w, 500, "Index nicht lesbar")
			return
		}
		state, date := "unknown", day.Format("2006-01-02")
		if recorded {
			state = "recorded"
		} else if len(visible.ids) > 0 && complete[date] == len(visible.ids) {
			state = "empty"
		}
		out = append(out, recordingDay{date, state})
	}
	jsonOut(w, 200, map[string]any{"month": first.Format("2006-01"), "days": out})
}
