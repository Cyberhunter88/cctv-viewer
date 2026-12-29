package viewer

import (
	"context"
	"fmt"
	"net/http"
	"strings"
)

const (
	defaultDiskWarnPercent = 5
	// diskOKMargin is how many percentage points above the limit end a reported warning. Systems
	// that delete old recordings themselves hover around one level and would report every change.
	diskOKMargin = 1
	// diskStatePrefix separates the states of file systems from those of cameras. Device numbers
	// change with a restart, so the state is kept for every camera on the file system.
	diskStatePrefix = "disk:"
)

type notifyDisk struct {
	Cameras []string `json:"cameras"`
	Free    uint64   `json:"free"`
	Total   uint64   `json:"total"`
	State   string   `json:"state"`
}

func (d storageDisk) freePercent() float64 {
	return float64(d.Free) / float64(d.Total) * 100
}

// storageLow lists the file systems below the limit for the warning above the recordings.
func (a *App) storageLow(w http.ResponseWriter, r *http.Request) {
	percent, low := a.config().DiskWarnPercent, []storageDisk{}
	if percent > 0 {
		cams, e := a.db.CamerasContext(r.Context())
		if e != nil {
			fail(w, 500, "Speicherplatz nicht lesbar")
			return
		}
		for _, disk := range a.recordingDisks(cams) {
			if disk.freePercent() < float64(percent) {
				low = append(low, disk)
			}
		}
	}
	jsonOut(w, 200, map[string]any{"disks": low, "percent": percent})
}

// germanBytes formats a size like the web interface, e.g. "1,5 GiB".
func germanBytes(bytes uint64) string {
	units, unit, value := []string{"B", "KiB", "MiB", "GiB", "TiB"}, 0, float64(bytes)
	for value >= 1024 && unit < len(units)-1 {
		value /= 1024
		unit++
	}
	return strings.Replace(strings.TrimSuffix(fmt.Sprintf("%.1f", value), ".0"), ".", ",", 1) + " " + units[unit]
}

func diskLine(d storageDisk, state string, cams []Camera) string {
	line := "Aufnahmespeicher fast voll: noch "
	if state == "ok" {
		line = "Aufnahmespeicher wieder in Ordnung: "
	}
	line += germanBytes(d.Free) + " von " + germanBytes(d.Total) + " frei"
	if len(d.Cameras) == len(cams) {
		return line
	}
	// Several file systems: the cameras tell which one is meant.
	names := []string{}
	for _, c := range cams {
		for _, id := range d.Cameras {
			if c.ID == id {
				names = append(names, c.Name)
			}
		}
	}
	return line + " (" + strings.Join(names, ", ") + ")"
}

// notifyDisks reports file systems that run full, in a message of their own. One that cannot
// be measured keeps its state, because an unreachable share says nothing about its space.
func (a *App) notifyDisks(ctx context.Context, cfg Config, cams []Camera) error {
	quiet, states := map[string]notifyState{}, map[string]notifyState{}
	if cfg.DiskWarnPercent == 0 {
		a.keepNotifyStates(ctx, true, states)
		return nil
	}
	for _, c := range cams {
		if old, ok := a.notifyStates[diskStatePrefix+c.ID]; ok {
			quiet[diskStatePrefix+c.ID], states[diskStatePrefix+c.ID] = old, old
		}
	}
	message, lines, broken := notifyMessage{}, []string{}, false
	for _, disk := range a.recordingDisks(cams) {
		var old notifyState
		for _, id := range disk.Cameras {
			if s := a.notifyStates[diskStatePrefix+id]; s.reported != "" || old.reported == "" && s.candidate != "" {
				old = s
			}
		}
		limit, current := float64(cfg.DiskWarnPercent), ""
		if old.reported != "" {
			limit += diskOKMargin
		}
		if disk.freePercent() < limit {
			current = "low"
		}
		next, report := old.advance(current)
		for _, id := range disk.Cameras {
			quiet[diskStatePrefix+id], states[diskStatePrefix+id] = next, next
			if report {
				quiet[diskStatePrefix+id] = old
			}
		}
		if !report {
			continue
		}
		state := "ok"
		if current != "" {
			state, broken = current, true
		}
		message.Disks = append(message.Disks, notifyDisk{Cameras: disk.Cameras, Free: disk.Free, Total: disk.Total, State: state})
		lines = append(lines, diskLine(disk, state, cams))
	}
	if len(lines) > 0 {
		message.Event = "storage_ok"
		if broken {
			message.Event = "storage_low"
		}
		message.Message = strings.Join(lines, "\n")
		if e := sendNotification(ctx, cfg, message); e != nil {
			a.keepNotifyStates(ctx, true, quiet)
			return e
		}
	}
	a.keepNotifyStates(ctx, true, states)
	return nil
}
