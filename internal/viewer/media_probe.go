package viewer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"time"
)

const formats = "mov,matroska,webm,avi,mpegts,h264,hevc,dhav"

// Media files of one camera are inspected by this many ffprobe processes at once.
const probeWorkers = 2

// scanProbe inspects one media file during indexing; tests replace it to cover
// the indexing logic without media tools.
var scanProbe = probeMedia

// Longer media is rejected while indexing. Time-range queries rely on this
// bound to limit how far before a range a recording can start.
const maxRecordingSeconds = 48 * 3600

func probe(ctx context.Context, f *os.File) (float64, string, error) {
	duration, codec, _, e := probeMedia(ctx, f)
	return duration, codec, e
}
func probeMedia(ctx context.Context, f *os.File) (float64, string, time.Time, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe,fd", "-format_whitelist", formats, "-show_entries", "format=duration:format_tags=creation_time:stream=codec_type,codec_name,duration:stream_tags=creation_time", "-of", "json", "/proc/self/fd/3")
	cmd.ExtraFiles = []*os.File{f}
	out, e := cmd.Output()
	if e != nil {
		return 0, "", time.Time{}, e
	}
	var info struct {
		Format struct {
			Duration string            `json:"duration"`
			Tags     map[string]string `json:"tags"`
		} `json:"format"`
		Streams []struct {
			CodecType string            `json:"codec_type"`
			CodecName string            `json:"codec_name"`
			Duration  string            `json:"duration"`
			Tags      map[string]string `json:"tags"`
		} `json:"streams"`
	}
	if e = json.Unmarshal(out, &info); e != nil {
		return 0, "", time.Time{}, e
	}
	var duration float64
	fmt.Sscan(info.Format.Duration, &duration)
	codec := ""
	for _, s := range info.Streams {
		if s.CodecType == "video" {
			codec = s.CodecName
			if duration <= 0 {
				fmt.Sscan(s.Duration, &duration)
			}
			break
		}
	}
	if codec == "" || math.IsNaN(duration) || math.IsInf(duration, 0) || duration <= 0 || duration > maxRecordingSeconds {
		return 0, "", time.Time{}, errors.New("ungültige Videodauer oder fehlende Videospur")
	}
	created, _ := time.Parse(time.RFC3339Nano, info.Format.Tags["creation_time"])
	if created.IsZero() {
		for _, stream := range info.Streams {
			if t, e := time.Parse(time.RFC3339Nano, stream.Tags["creation_time"]); e == nil {
				created = t
				break
			}
		}
	}
	return duration, codec, created, nil
}
