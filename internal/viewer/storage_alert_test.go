package viewer

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

// fakeDisks gives every camera folder a disk of its own with the free percentage from the map.
func fakeDisks(a *App, free map[string]uint64) {
	a.measureDisk = func(_ *os.Root, folder string) (device, available, total uint64, err error) {
		percent, ok := free[folder]
		if !ok {
			return 0, 0, 0, errors.New("offline")
		}
		return uint64(folder[0]), percent << 30, 100 << 30, nil
	}
}

func diskApp(t *testing.T) *App {
	t.Helper()
	a, off := testApp(t), 0
	for id, folder := range map[string]string{"front": "nas/front", "garden": "nas/garden", "yard": "usb/yard"} {
		// The storage warning does not depend on the warnings of the cameras.
		if e := a.db.SaveCamera(Camera{ID: id, Name: "Kamera " + id, Folder: folder, AlertHours: &off}); e != nil {
			t.Fatal(e)
		}
	}
	a.cfg.DiskWarnPercent = 5
	return a
}

func TestStorageLowListsOnlyDisksBelowTheLimit(t *testing.T) {
	a := diskApp(t)
	free := map[string]uint64{"nas/front": 4, "nas/garden": 4, "usb/yard": 5}
	fakeDisks(a, free)
	cookie, s := login(t, a)
	get := func() (out struct {
		Disks   []storageDisk `json:"disks"`
		Percent int           `json:"percent"`
	}) {
		t.Helper()
		w := request(a, "GET", "/api/admin/storage/low", nil, cookie, "")
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Disks == nil {
			t.Fatal(w.Code, w.Body.String())
		}
		return out
	}
	if out := get(); out.Percent != 5 || len(out.Disks) != 1 || len(out.Disks[0].Cameras) != 2 || out.Disks[0].Free != 4<<30 {
		t.Fatalf("%+v", out)
	}
	save := func(value any) int {
		return request(a, "PUT", "/api/admin/settings", map[string]any{"version": a.settingsVersion, "values": map[string]any{"diskWarnPercent": value}}, cookie, s.CSRF).Code
	}
	for _, bad := range []any{-1, 51, 2.5, "5"} {
		if code := save(bad); code != 400 {
			t.Fatal(bad, code)
		}
	}
	if code := save(10); code != 200 || len(get().Disks) != 2 {
		t.Fatal(code, get())
	}
	if code := save(0); code != 200 || len(get().Disks) != 0 {
		t.Fatal(code, get())
	}
	if w := request(a, "GET", "/api/admin/storage/low", nil, nil, ""); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if _, e := a.db.Exec(`UPDATE sessions SET role='viewer'`); e != nil {
		t.Fatal(e)
	}
	if w := request(a, "GET", "/api/admin/storage/low", nil, cookie, ""); w.Code != 403 {
		t.Fatal(w.Code)
	}
}

func TestStorageLowIsReportedOnce(t *testing.T) {
	a := diskApp(t)
	receiver := newNotifyReceiver(t)
	a.cfg.NotifyURL = receiver.URL
	free := map[string]uint64{"nas/front": 4, "nas/garden": 4, "usb/yard": 50}
	fakeDisks(a, free)
	check := func(times int) []string {
		t.Helper()
		for range times {
			if e := a.checkNotifications(t.Context()); e != nil {
				t.Fatal(e)
			}
		}
		return receiver.take()
	}
	nas := func(percent uint64) { free["nas/front"], free["nas/garden"] = percent, percent }
	if got := check(1); len(got) != 0 {
		t.Fatal("reported after one check", got)
	}
	// A failed delivery is repeated.
	receiver.mu.Lock()
	receiver.status = 500
	receiver.mu.Unlock()
	if e := a.checkNotifications(t.Context()); e == nil {
		t.Fatal("failed delivery not returned")
	}
	receiver.mu.Lock()
	receiver.status = 204
	receiver.mu.Unlock()
	got := check(3)
	var message notifyMessage
	if len(got) != 1 || json.Unmarshal([]byte(got[0]), &message) != nil {
		t.Fatal(got)
	}
	if message.Event != "storage_low" || len(message.Cameras) != 0 || len(message.Disks) != 1 || message.Disks[0].State != "low" || len(message.Disks[0].Cameras) != 2 {
		t.Fatalf("%+v", message)
	}
	if !strings.HasPrefix(message.Message, "Aufnahmespeicher fast voll: noch 4 GiB von 100 GiB frei (Kamera ") || strings.Contains(message.Message, "yard") {
		t.Fatal(message.Message)
	}
	// Just above the limit, unreachable, or after a restart nothing new is told.
	nas(5)
	if got = check(3); len(got) != 0 {
		t.Fatal("solved within the margin", got)
	}
	delete(free, "nas/front")
	delete(free, "nas/garden")
	if got = check(3); len(got) != 0 {
		t.Fatal("unreachable disk reported", got)
	}
	nas(4)
	a.notifyStates, a.notifyLoaded, a.notifySaved = nil, false, ""
	if got = check(3); len(got) != 0 {
		t.Fatal("reported again after a restart", got)
	}
	// Another camera on the same disk is no news either.
	off := 0
	if e := a.db.SaveCamera(Camera{ID: "added", Name: "Neu", Folder: "nas/added", AlertHours: &off}); e != nil {
		t.Fatal(e)
	}
	free["nas/added"] = 4
	if got = check(3); len(got) != 0 {
		t.Fatal("reported again for a new camera", got)
	}
	nas(6)
	free["nas/added"] = 6
	a.cfg.NotifyFormat = notifyText
	if got = check(3); len(got) != 1 || !strings.HasPrefix(got[0], "Aufnahmespeicher wieder in Ordnung: 6 GiB von 100 GiB frei") {
		t.Fatal(got)
	}
	// Turned off: forgotten without a message.
	nas(1)
	free["nas/added"] = 1
	if got = check(2); len(got) != 1 {
		t.Fatal(got)
	}
	a.cfg.DiskWarnPercent = 0
	if got = check(2); len(got) != 0 || len(a.notifyStates) != 4 {
		t.Fatal(got, a.notifyStates)
	}
}

func TestCameraAndStorageStatesStayApart(t *testing.T) {
	a := diskApp(t)
	receiver := newNotifyReceiver(t)
	a.cfg.NotifyURL, a.cfg.NotifyFormat = receiver.URL, notifyText
	hours := 24
	if e := a.db.SaveCamera(Camera{ID: "front", Name: "Vorne", Folder: "nas/front", AlertHours: &hours}); e != nil {
		t.Fatal(e)
	}
	fakeDisks(a, map[string]uint64{"nas/front": 1, "nas/garden": 1, "usb/yard": 1})
	for range 4 {
		if e := a.checkNotifications(t.Context()); e != nil {
			t.Fatal(e)
		}
	}
	got := receiver.take()
	if len(got) != 2 || got[0] != "Vorne: Aufnahmeordner nicht erreichbar" || strings.Count(got[1], "fast voll") != 2 {
		t.Fatal(got)
	}
}

func TestGermanBytes(t *testing.T) {
	for bytes, want := range map[uint64]string{0: "0 B", 1536: "1,5 KiB", 40 << 30: "40 GiB", 5 << 50: "5120 TiB"} {
		if got := germanBytes(bytes); got != want {
			t.Error(got, want)
		}
	}
}
