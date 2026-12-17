package viewer

import (
	"bytes"
	"encoding/json"
	"image/png"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/Cyberhunter88/cctv-viewer/web"
)

// The Android app reads the manifest of the page for its home screen shortcuts and symbols,
// so every symbol must be delivered and every shortcut must stay on this server.
func TestManifestSymbolsAndShortcutsAreServed(t *testing.T) {
	a := testApp(t)
	a.assets = web.Assets()
	w := assetRequest(a, "/manifest.webmanifest", nil)
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/manifest+json" {
		t.Fatal(w.Code, w.Header())
	}
	var manifest struct {
		Icons []struct {
			Src, Type, Sizes, Purpose string
		}
		Shortcuts []struct {
			Name      string
			ShortName string `json:"short_name"`
			URL       string
		}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &manifest); err != nil {
		t.Fatal(err)
	}
	sizes, maskable := map[int]bool{}, false
	for _, icon := range manifest.Icons {
		served := assetRequest(a, icon.Src, nil)
		if served.Code != 200 || served.Header().Get("Content-Type") != icon.Type {
			t.Fatalf("%s: %d %s", icon.Src, served.Code, served.Header().Get("Content-Type"))
		}
		if icon.Type != "image/png" {
			continue
		}
		if served.Header().Get("Content-Encoding") != "" {
			t.Fatalf("%s compressed again", icon.Src)
		}
		config, err := png.DecodeConfig(bytes.NewReader(served.Body.Bytes()))
		if err != nil {
			t.Fatal(icon.Src, err)
		}
		if icon.Sizes != strconv.Itoa(config.Width)+"x"+strconv.Itoa(config.Height) || config.Width != config.Height {
			t.Fatalf("%s declares %s but is %dx%d", icon.Src, icon.Sizes, config.Width, config.Height)
		}
		sizes[config.Width] = true
		maskable = maskable || icon.Purpose == "maskable"
	}
	if !sizes[192] || !sizes[512] || !maskable {
		t.Fatal("192, 512 and maskable symbols are required", sizes, maskable)
	}
	if len(manifest.Shortcuts) < 3 {
		t.Fatal("shortcuts missing", manifest.Shortcuts)
	}
	base, _ := url.Parse("https://cctv.example.org/manifest.webmanifest")
	for _, shortcut := range manifest.Shortcuts {
		target, err := base.Parse(shortcut.URL)
		if err != nil || target.Host != base.Host || target.Path != "/" || !strings.HasPrefix(shortcut.URL, "/#") {
			t.Fatalf("shortcut %q leaves the start page: %s", shortcut.Name, shortcut.URL)
		}
		if shortcut.Name == "" || len([]rune(shortcut.ShortName)) > 10 {
			t.Fatalf("shortcut names: %q / %q", shortcut.Name, shortcut.ShortName)
		}
	}
}
