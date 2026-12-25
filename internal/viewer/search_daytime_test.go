package viewer

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestSearchByTimeOfDay(t *testing.T) {
	a := testApp(t)
	cookie, _ := login(t, a)
	if e := a.db.SaveCamera(Camera{ID: "front", Name: "Front", Folder: "front", ViewMode: "single"}); e != nil {
		t.Fatal(e)
	}
	if e := a.db.SaveCamera(Camera{ID: "dual", Name: "Dual", Folder: "dual", ViewMode: "dual", WideMarker: "_wide", ZoomMarker: "_zoom", ZoomOffset: 60}); e != nil {
		t.Fatal(e)
	}
	add := func(id, camera, file, local string, seconds float64) {
		t.Helper()
		start, e := time.ParseInLocation("2006-01-02 15:04:05", local, mustBerlin())
		if e != nil {
			t.Fatal(e)
		}
		if _, e = a.db.Exec(`INSERT INTO recordings(id,camera_id,path,start,duration,codec,size,mod,filename) VALUES(?,?,?,?,?,'h264',1,1,?)`, id, camera, camera+"/"+file, start.Unix(), seconds, file); e != nil {
			t.Fatal(e)
		}
	}
	// Winter, summer and winter again: the same wall clock time has different UTC times.
	add("winter-night", "front", "a.mp4", "2026-01-10 23:30:00", 30)
	add("summer-night", "front", "b.mp4", "2026-07-10 22:00:00", 30)
	add("summer-morning", "front", "c.mp4", "2026-07-11 05:59:59", 30)
	add("summer-end", "front", "d.mp4", "2026-07-11 06:00:00", 30)
	add("summer-before", "front", "e.mp4", "2026-07-11 21:59:00", 60)
	add("summer-into", "front", "f.mp4", "2026-07-12 21:59:00", 61)
	add("late-noon", "front", "g.mp4", "2026-12-24 12:00:00", 30)
	add("late-midnight", "front", "h.mp4", "2026-12-24 00:00:00", 30)
	// The corrected start of the zoom picture decides, not the stored one.
	add("zoom", "dual", "x_zoom.mp4", "2026-12-24 21:59:30", 10)
	search := func(from, to string) (int, []string) {
		w := request(a, "GET", "/api/search?"+url.Values{"timeFrom": {from}, "timeTo": {to}, "order": {"asc"}}.Encode(), nil, cookie, "")
		ids := []string{}
		for _, part := range strings.Split(w.Body.String(), `"id":"`)[1:] {
			ids = append(ids, part[:strings.Index(part, `"`)])
		}
		return w.Code, ids
	}
	for _, test := range []struct {
		from, to string
		want     []string
	}{
		{"22:00", "06:00", []string{"winter-night", "summer-night", "summer-morning", "summer-into", "late-midnight", "zoom"}},
		{"06:00", "22:00", []string{"summer-morning", "summer-end", "summer-before", "summer-into", "late-noon"}},
		{"12:00", "12:01", []string{"late-noon"}},
		{"23:00", "", []string{"winter-night"}},
		{"", "00:01", []string{"late-midnight"}},
		{"23:00", "00:00", []string{"winter-night"}},
		{"00:00", "", []string{"winter-night", "summer-night", "summer-morning", "summer-end", "summer-before", "summer-into", "late-midnight", "late-noon", "zoom"}},
	} {
		if code, got := search(test.from, test.to); code != 200 || !slices.Equal(got, test.want) {
			t.Errorf("%s-%s: %d\n got %v\nwant %v", test.from, test.to, code, got, test.want)
		}
	}
	for _, bad := range [][2]string{{"22:00", "22:00"}, {"24:00", "06:00"}, {"7:00", "08:00"}, {"abc", ""}, {"", "00:00"}} {
		if code, _ := search(bad[0], bad[1]); code != 400 {
			t.Errorf("%v accepted with %d", bad, code)
		}
	}
}

func TestBerlinOffsetMatchesTheTimeZone(t *testing.T) {
	a := testApp(t)
	oldest, newest := time.Date(2019, 3, 1, 0, 0, 0, 0, time.UTC).Unix(), time.Date(2027, 11, 1, 0, 0, 0, 0, time.UTC).Unix()
	expression, args := berlinOffset("v.t", oldest, newest)
	for at := oldest; at <= newest; at += 86400*9 + 3607 {
		var got int
		if e := a.db.QueryRow(fmt.Sprintf(`SELECT %s FROM (SELECT ? AS t) v`, expression), append(slices.Clone(args), at)...).Scan(&got); e != nil {
			t.Fatal(e)
		}
		if _, want := time.Unix(at, 0).In(mustBerlin()).Zone(); got != want {
			t.Fatal(time.Unix(at, 0).UTC(), got, want)
		}
	}
}
