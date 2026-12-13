package viewer

import (
	"context"
	"time"
)

// markAlerts reports cameras whose source is gone or that stopped recording. The
// index only knows about missing recordings if it looked recently, so without a
// current automatic scan no camera is called stale.
func (a *App) markAlerts(ctx context.Context, cams []Camera, now time.Time) error {
	cfg := a.config()
	window := time.Duration(2*cfg.AutoScanMinutes+30) * time.Minute
	checked := map[string]bool{}
	if cfg.AutoScan {
		// Shortly after midnight the last check still belongs to the day before.
		// The extra day covers cameras in other time zones.
		rows, e := a.db.reader().QueryContext(ctx, `SELECT DISTINCT camera_id FROM camera_days WHERE checked>=? AND date>=?`, now.Add(-window).Unix(), now.Add(-window).In(mustBerlin()).AddDate(0, 0, -1).Format("2006-01-02"))
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if e = rows.Scan(&id); e != nil {
				return e
			}
			checked[id] = true
		}
		if e = rows.Err(); e != nil {
			return e
		}
	}
	for i := range cams {
		c := &cams[i]
		switch {
		case c.AlertHours == nil || *c.AlertHours == 0:
			// The warning is turned off for this camera, including an offline source.
		case c.SourceStatus == "offline":
			c.Alert = "offline"
		case checked[c.ID] && c.LastRecording > 0 && float64(now.Unix())-c.LastRecording > float64(*c.AlertHours)*3600:
			c.Alert = "stale"
		}
	}
	return nil
}
