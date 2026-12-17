package viewer

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"strconv"
	"strings"
)

type staticAsset struct {
	body, gzip     []byte
	etag, gzipETag string
	contentType    string
	// version identifies the content; index.html links it as ?v=<version>.
	version string
}

// versionedAssets are linked from index.html with their content version, so a
// request carrying the current version may be cached without revalidation.
var versionedAssets = []string{"theme.js", "style.css", "app.js"}

var staticAssetTypes = map[string]string{
	"index.html":          "text/html; charset=utf-8",
	"app.js":              "text/javascript; charset=utf-8",
	"chunks/hls.light.js": "text/javascript; charset=utf-8",
	// Shared code and the administration pages, which load after sign-in.
	"chunks/chunk.js":      "text/javascript; charset=utf-8",
	"chunks/management.js": "text/javascript; charset=utf-8",
	"theme.js":             "text/javascript; charset=utf-8",
	"style.css":            "text/css; charset=utf-8",
	"favicon.svg":          "image/svg+xml",
	"manifest.webmanifest": "application/manifest+json",
	"favicon.ico":          "image/x-icon",
	// Home screen symbols of the manifest; the maskable one keeps its motif in the safe zone.
	"icons/icon-192.png":          "image/png",
	"icons/icon-512.png":          "image/png",
	"icons/icon-maskable-512.png": "image/png",
}

// staticAssets reads the embedded files once and prepares their compressed
// variants and validators. index.html is prepared last, because it links the
// other files with their content versions.
func (a *App) staticAssets() map[string]staticAsset {
	a.assetOnce.Do(func() {
		a.assetCache = map[string]staticAsset{}
		for name, contentType := range staticAssetTypes {
			if name == "index.html" {
				continue
			}
			if body, e := fs.ReadFile(a.assets, name); e == nil {
				// Images are already compressed; gzip would only cost time.
				a.assetCache[name] = newStaticAsset(body, contentType, !strings.HasPrefix(contentType, "image/") || contentType == "image/svg+xml")
			}
		}
		body, e := fs.ReadFile(a.assets, "index.html")
		if e != nil {
			return
		}
		html := string(body)
		for _, name := range versionedAssets {
			if item, ok := a.assetCache[name]; ok {
				html = strings.ReplaceAll(html, `"/`+name+`"`, `"/`+name+`?v=`+item.version+`"`)
			}
		}
		a.assetCache["index.html"] = newStaticAsset([]byte(html), staticAssetTypes["index.html"], true)
	})
	return a.assetCache
}

func newStaticAsset(body []byte, contentType string, compress bool) staticAsset {
	sum := sha256.Sum256(body)
	tag := hex.EncodeToString(sum[:12])
	item := staticAsset{body: body, etag: `"` + tag + `"`, contentType: contentType, version: tag}
	if compress {
		var packed bytes.Buffer
		writer, _ := gzip.NewWriterLevel(&packed, gzip.BestCompression)
		writer.Write(body)
		if writer.Close() == nil && packed.Len() < len(body) {
			item.gzip, item.gzipETag = packed.Bytes(), `"`+tag+`-gzip"`
		}
	}
	return item
}

func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		coding, parameters, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			continue
		}
		quality := strings.TrimPrefix(strings.ReplaceAll(strings.ToLower(parameters), " ", ""), "q=")
		value, e := strconv.ParseFloat(quality, 64)
		return parameters == "" || e != nil || value > 0
	}
	return false
}

// serveAsset delivers the embedded frontend with validators and compression.
func (a *App) serveAsset(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	item, ok := a.staticAssets()[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	// The bundle has fixed names, so browsers revalidate instead of
	// downloading it again on every visit. A link carrying the current
	// content version names exactly this content and never needs that.
	header := w.Header()
	header.Set("Content-Type", item.contentType)
	header.Set("Cache-Control", "no-cache")
	if version := r.URL.Query().Get("v"); version != "" && version == item.version {
		header.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	header.Add("Vary", "Accept-Encoding")
	body, etag := item.body, item.etag
	if item.gzip != nil && acceptsGzip(r.Header.Get("Accept-Encoding")) {
		body, etag = item.gzip, item.gzipETag
		header.Set("Content-Encoding", "gzip")
	}
	header.Set("ETag", etag)
	if etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	header.Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method != http.MethodHead {
		w.Write(body)
	}
}
