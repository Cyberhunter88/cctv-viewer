package viewer

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCameraAlerts(t *testing.T) {
	a := testApp(t)
	now := time.Now()
	hours := func(n int) *int { return &n }
	if e := a.db.SaveCamera(Camera{ID: "c", Name: "c", Folder: "c", Timezone: "Europe/Berlin"}); e != nil {
		t.Fatal(e)
	}
	check := func(at time.Time) {
		t.Helper()
		if _, e := a.db.Exec(`INSERT INTO camera_days VALUES('c',?,?,0) ON CONFLICT DO UPDATE SET checked=excluded.checked`, at.In(mustBerlin()).Format("2006-01-02"), at.Unix()); e != nil {
			t.Fatal(e)
		}
	}
	alert := func(c Camera) string {
		t.Helper()
		c.ID = "c"
		cams := []Camera{c}
		if e := a.markAlerts(t.Context(), cams, now); e != nil {
			t.Fatal(e)
		}
		return cams[0].Alert
	}
	old := Camera{SourceStatus: "online", AlertHours: hours(6), LastRecording: float64(now.Add(-7 * time.Hour).Unix())}
	a.cfg.AutoScan = true
	if got := alert(old); got != "" {
		t.Fatal("unchecked index reported a stopped camera", got)
	}
	check(now.Add(-48 * time.Hour))
	if got := alert(old); got != "" {
		t.Fatal("outdated index reported a stopped camera", got)
	}
	check(now)
	if got := alert(old); got != "stale" {
		t.Fatal(got)
	}
	for name, tc := range map[string]struct {
		change func(*Camera)
		want   string
	}{
		"recent":  {func(c *Camera) { c.LastRecording = float64(now.Add(-5 * time.Hour).Unix()) }, ""},
		"never":   {func(c *Camera) { c.LastRecording = 0 }, ""},
		"offline": {func(c *Camera) { c.SourceStatus = "offline" }, "offline"},
		"off":     {func(c *Camera) { c.SourceStatus, c.AlertHours = "offline", hours(0) }, ""},
	} {
		c := old
		tc.change(&c)
		if got := alert(c); got != tc.want {
			t.Error(name, got)
		}
	}
	a.cfg.AutoScan = false
	if got := alert(old); got != "" {
		t.Fatal("warning without automatic indexing", got)
	}
}

func TestAlertHoursKeepStoredValue(t *testing.T) {
	a := testApp(t)
	os.Mkdir(filepath.Join(a.cfg.RecordingsDir, "c"), 0700)
	cookie, s := login(t, a)
	camera := map[string]any{"name": "c", "folder": "c", "timezone": "Europe/Berlin", "format": "automatic", "indexingMode": "full"}
	save := func(want, code int) {
		t.Helper()
		w := request(a, "POST", "/api/cameras", camera, cookie, s.CSRF)
		if w.Code != code {
			t.Fatal(w.Code, w.Body.String())
		}
		if code != 200 {
			return
		}
		var out Camera
		json.Unmarshal(w.Body.Bytes(), &out)
		camera["id"] = out.ID
		if c, e := a.db.Camera(out.ID); e != nil || *c.AlertHours != want {
			t.Fatal(*c.AlertHours, e)
		}
	}
	save(24, 200)
	camera["alertHours"] = 0
	save(0, 200)
	delete(camera, "alertHours")
	save(0, 200)
	camera["alertHours"] = 721
	save(0, 400)
}

func TestRecordingDays(t *testing.T) {
	a := testApp(t)
	cookie, _ := login(t, a)
	for _, id := range []string{"a", "b"} {
		if e := a.db.SaveCamera(Camera{ID: id, Name: id, Folder: id, Timezone: "Europe/Berlin"}); e != nil {
			t.Fatal(e)
		}
	}
	at := func(day, hour, minute int) float64 {
		return float64(time.Date(2026, 10, day, hour, minute, 0, 0, mustBerlin()).Unix())
	}
	for id, r := range map[string][2]float64{"night": {at(3, 23, 59), 120}, "image": {at(8, 12, 0), 1}, "switch": {at(25, 23, 30), 60}} {
		codec := "h264"
		if id == "image" {
			codec = "jpeg"
		}
		if _, e := a.db.Exec(`INSERT INTO recordings(id,camera_id,path,start,duration,codec,size,mod) VALUES(?,'a',?,?,?,?,1,1)`, id, id, r[0], r[1], codec); e != nil {
			t.Fatal(e)
		}
	}
	a.db.Exec(`INSERT INTO camera_days VALUES('a','2026-10-06',1,1),('b','2026-10-06',1,1),('a','2026-10-07',1,1),('a','2026-10-08',1,1),('b','2026-10-08',1,0)`)
	days := func(month string) map[string]string {
		t.Helper()
		w := request(a, "GET", "/api/recording-days?month="+month, nil, cookie, "")
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		var out struct{ Days []recordingDay }
		json.Unmarshal(w.Body.Bytes(), &out)
		states := map[string]string{}
		for _, d := range out.Days {
			states[d.Date] = d.State
		}
		return states
	}
	got := days("2026-10")
	if len(got) != 31 {
		t.Fatal(got)
	}
	for date, want := range map[string]string{
		"2026-10-02": "unknown", "2026-10-03": "recorded", "2026-10-04": "recorded", "2026-10-05": "unknown",
		"2026-10-06": "empty", "2026-10-07": "unknown", "2026-10-08": "unknown", "2026-10-25": "recorded", "2026-10-26": "unknown",
	} {
		if got[date] != want {
			t.Error(date, got[date], want)
		}
	}
	if len(days("2026-02")) != 28 {
		t.Error("February")
	}
	for _, month := range []string{"", "2026-13", "2026-10-01", "1200-01"} {
		if w := request(a, "GET", "/api/recording-days?month="+month, nil, cookie, ""); w.Code != 400 {
			t.Error(month, w.Code)
		}
	}
	if status := a.scanStatus(); status.Running || status.Completion != 0 {
		t.Error("calendar started a scan", status)
	}
	// A restricted account learns nothing about the days of other cameras.
	a.db.Exec(`INSERT INTO camera_restrictions VALUES('local','guest')`)
	a.db.Exec(`INSERT INTO camera_access VALUES('local','guest','b')`)
	cookie, _ = accessCookie(t, a, Session{Subject: "guest", Role: "viewer", Kind: "local"})
	if got = days("2026-10"); got["2026-10-03"] != "unknown" || got["2026-10-06"] != "empty" {
		t.Error("other cameras visible", got)
	}
}

func TestStorageEstimate(t *testing.T) {
	today := time.Date(2026, 10, 20, 12, 0, 0, 0, mustBerlin())
	day := func(back int, bytes int64) storageDay {
		videos := 1
		if bytes == 0 {
			videos = 0
		}
		return storageDay{today.AddDate(0, 0, -back).Format("2006-01-02"), videos, bytes}
	}
	cameras := []storageCamera{
		// Today is incomplete, and a day without recordings counts as consumption of zero.
		{ID: "a", Days: []storageDay{day(4, 100), day(3, 0), day(2, 100), day(1, 100), day(0, 9999)}},
		{ID: "b", Days: []storageDay{day(1, 100)}},
		{ID: "other", Days: []storageDay{day(1, 5000)}},
	}
	disk := storageDisk{Cameras: []string{"a", "b"}}
	disk.estimate(cameras, today)
	if disk.DailyBytes != 100 {
		t.Fatal(disk.DailyBytes)
	}
	short := storageDisk{Cameras: []string{"b"}}
	short.estimate(cameras, today)
	if short.DailyBytes != 0 {
		t.Fatal("estimate from one day", short.DailyBytes)
	}
	a := testApp(t)
	os.Mkdir(filepath.Join(a.cfg.RecordingsDir, "a"), 0700)
	os.Mkdir(filepath.Join(a.cfg.RecordingsDir, "b"), 0700)
	disks := a.recordingDisks([]Camera{{ID: "a", Folder: "a"}, {ID: "b", Folder: "b"}, {ID: "gone", Folder: "gone"}})
	if len(disks) != 1 || len(disks[0].Cameras) != 2 || disks[0].Total == 0 || disks[0].Free > disks[0].Total {
		t.Fatal(disks)
	}
}
