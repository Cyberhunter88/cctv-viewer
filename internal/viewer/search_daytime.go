package viewer

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

const daySeconds = 24 * 3600

// dayTime reads "HH:MM" as seconds since midnight.
func dayTime(raw string) (int, error) {
	t, e := time.Parse("15:04", raw)
	if e != nil || len(raw) != 5 {
		return 0, errors.New("Uhrzeit ungültig")
	}
	return t.Hour()*3600 + t.Minute()*60, nil
}

// berlinOffset builds an expression for the difference between Berlin local time and UTC
// at start. SQLite knows no time zones, so the daylight saving changes between the oldest
// and the newest recording become the branches of a CASE.
func berlinOffset(start string, oldest, newest int64) (string, []any) {
	var sb strings.Builder
	args := []any{}
	sb.WriteString("CASE")
	for t := time.Unix(oldest, 0).In(mustBerlin()); ; {
		_, offset := t.Zone()
		_, end := t.ZoneBounds()
		// The limit only protects against absurd dates in the index.
		if end.IsZero() || end.Unix() > newest || len(args) > 800 {
			sb.WriteString(" WHEN 1 THEN ? END")
			return sb.String(), append(args, offset)
		}
		sb.WriteString(" WHEN " + start + "<? THEN ?")
		args = append(args, end.Unix(), offset)
		t = end
	}
}

// dayTimeCondition selects recordings that overlap a daily time window in Berlin local
// time, for example 22:00 to 06:00 across midnight. A missing side means midnight.
func dayTimeCondition(ctx context.Context, tx *sql.Tx, start, rawFrom, rawTo string) (string, []any, error) {
	from, to := 0, daySeconds
	var e error
	if rawFrom != "" {
		if from, e = dayTime(rawFrom); e != nil {
			return "", nil, e
		}
	}
	if rawTo != "" {
		if to, e = dayTime(rawTo); e != nil {
			return "", nil, e
		}
	}
	if from == to {
		return "", nil, errors.New("Uhrzeit von und bis dürfen nicht gleich sein")
	}
	length := (to - from + daySeconds) % daySeconds
	if length == 0 {
		length = daySeconds
	}
	var oldest, newest, correction float64
	if e = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT MIN(start) FROM recordings),0),COALESCE((SELECT MAX(start) FROM recordings),0),COALESCE((SELECT MAX(ABS(zoom_offset)) FROM cameras),0)`).Scan(&oldest, &newest, &correction); e != nil {
		return "", nil, errSearchUnavailable
	}
	offset, args := berlinOffset(start, int64(oldest-correction), int64(newest+correction)+1)
	// The time between the opening of the window and the start of the recording, within one day.
	// Either the recording starts inside the window, or the window opens while it runs.
	since := "((CAST(" + start + " AS INTEGER)+(" + offset + ")+?)%86400)"
	args = append(args, daySeconds-from)
	condition := "(" + since + "<? OR 86400-" + since + "<r.duration)"
	all := append(append([]any{}, args...), length)
	return condition, append(all, args...), nil
}

var errSearchUnavailable = errors.New("Suche nicht verfügbar")
