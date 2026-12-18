package viewer

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestThumbnailUsesKeyframesAndFallsBackBehindTheLast(t *testing.T) {
	clip := filepath.Join(t.TempDir(), "clip.mp4")
	// Keyframes at 0, 8 and 16 s; nothing but dependent frames follows until 24 s.
	out, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=24", "-c:v", "libx264", "-preset", "ultrafast", "-g", "80", "-keyint_min", "80", "-sc_threshold", "0", clip).CombinedOutput()
	if err != nil {
		t.Fatal(err, string(out))
	}
	source, err := os.Open(clip)
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	run := func(offset int, keyframes bool) int64 {
		name := filepath.Join(t.TempDir(), "direct.jpg")
		cmd := exec.Command("ffmpeg", thumbnailArgs(offset, keyframes, name)...)
		cmd.ExtraFiles = []*os.File{source}
		_ = cmd.Run()
		st, err := os.Stat(name)
		if err != nil {
			return 0
		}
		return st.Size()
	}
	if run(10, true) == 0 {
		t.Fatal("no keyframe preview inside the clip")
	}
	if run(20, true) != 0 {
		t.Fatal("clip has a keyframe behind 20 s, the fallback is not exercised")
	}
	for _, offset := range []int{0, 10, 20} {
		name := filepath.Join(t.TempDir(), "preview.jpg")
		size, err := renderThumbnail(t.Context(), source, offset, name)
		if err != nil || size == 0 {
			t.Fatal(offset, size, err)
		}
		if st, err := os.Stat(name); err != nil || st.Size() != size {
			t.Fatal(offset, err)
		}
	}
	if strings.Contains(strings.Join(thumbnailArgs(0, false, "x"), " "), "-skip_frame") {
		t.Fatal("full decoding skips frames")
	}
}

func TestLargeListsAreCompressedButSessionsNever(t *testing.T) {
	a := testApp(t)
	cookie, _ := login(t, a)
	if err := a.db.SaveCamera(Camera{ID: "cam", Name: "Kamera", Folder: "cam", Pattern: "{YYYY}{MM}{DD}{hh}{mm}{ss}.mp4", Timezone: "Europe/Berlin"}); err != nil {
		t.Fatal(err)
	}
	from, _, _ := dayBounds("2026-10-14")
	for i := range 100 {
		if _, err := a.db.Exec(`INSERT INTO recordings(id,camera_id,path,start,duration,codec,size,mod,filename) VALUES(?,'cam',?,?,30,'h264',1,1,'x.mp4')`, fmt.Sprintf("%032d", i), fmt.Sprintf("cam/%d.mp4", i), from.Unix()+int64(i*60)); err != nil {
			t.Fatal(err)
		}
	}
	get := func(path, encoding string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.AddCookie(cookie)
		r.Header.Set("Accept-Encoding", encoding)
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatal(path, w.Code, w.Body.String())
		}
		return w
	}
	for path, key := range map[string]string{"/api/day?refresh=1&date=2026-10-14": "recordings", "/api/search": "results"} {
		plain, packed := get(path, ""), get(path, "gzip")
		if plain.Header().Get("Content-Encoding") != "" || packed.Header().Get("Content-Encoding") != "gzip" || packed.Header().Get("Vary") != "Accept-Encoding" || packed.Header().Get("Cache-Control") != "no-store" || packed.Body.Len() >= plain.Body.Len()/2 {
			t.Fatal(path, plain.Header(), packed.Header(), plain.Body.Len(), packed.Body.Len())
		}
		reader, err := gzip.NewReader(packed.Body)
		if err != nil {
			t.Fatal(err)
		}
		var data map[string]json.RawMessage
		var items []json.RawMessage
		if err = json.NewDecoder(reader).Decode(&data); err != nil {
			t.Fatal(path, err)
		}
		if err = json.Unmarshal(data[key], &items); err != nil || len(items) != 100 {
			t.Fatal(path, len(items), err)
		}
	}
	if w := get("/api/day?refresh=1&date=2026-10-20", "gzip"); w.Header().Get("Content-Encoding") != "" {
		t.Fatal("small answer was compressed")
	}
	if w := get("/api/session", "gzip"); w.Header().Get("Content-Encoding") != "" {
		t.Fatal("answer with the CSRF token was compressed")
	}
}

func TestCacheIsWalkedOnlyWhenNeeded(t *testing.T) {
	dir := t.TempDir()
	cache := filepath.Join(dir, "cache")
	if err := os.MkdirAll(cache, 0700); err != nil {
		t.Fatal(err)
	}
	a := &App{cfg: Config{DataDir: dir, CacheBytes: 4000}, streams: map[string]*stream{}}
	write := func(name string, age time.Duration) {
		path := filepath.Join(cache, name)
		if err := os.WriteFile(path, make([]byte, 1000), 0600); err != nil {
			t.Fatal(err)
		}
		stamp := time.Now().Add(-age)
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	write("old.jpg", 3*time.Hour)
	a.maintainCache(0)
	if a.cacheSize != 1000 || a.cacheMeasured.IsZero() {
		t.Fatal("first call did not measure", a.cacheSize)
	}
	measured := a.cacheMeasured
	write("middle.jpg", 2*time.Hour)
	a.maintainCache(1000)
	if a.cacheSize != 2000 || a.cacheMeasured != measured {
		t.Fatal("cache was walked below its budget", a.cacheSize)
	}
	write("new.jpg", time.Hour)
	a.maintainCache(1000)
	if _, err := os.Stat(filepath.Join(cache, "old.jpg")); !os.IsNotExist(err) {
		t.Fatal("oldest preview kept over budget", err)
	}
	if a.cacheSize != 2000 || a.cacheMeasured == measured {
		t.Fatal("size after pruning", a.cacheSize)
	}
	// An outdated measurement is repeated, so files removed elsewhere are noticed.
	os.Remove(filepath.Join(cache, "new.jpg"))
	a.cacheMeasured = time.Now().Add(-cacheRecount)
	a.maintainCache(0)
	if a.cacheSize != 1000 {
		t.Fatal("outdated size was trusted", a.cacheSize)
	}
}
