package viewer

import (
	"net/http"
	"time"
)

const storageDays = 30

type storageDay struct {
	Date   string `json:"date"`
	Videos int    `json:"videos"`
	Bytes  int64  `json:"bytes"`
}

type storageCamera struct {
	ID     string       `json:"id"`
	Name   string       `json:"name"`
	Videos int          `json:"videos"`
	Bytes  int64        `json:"bytes"`
	Oldest float64      `json:"oldest"`
	Newest float64      `json:"newest"`
	Days   []storageDay `json:"days"`
}

// storageOverview reports the indexed recording volume per camera. Sizes come
// from the index, so the recordings themselves are not read. Days follow the
// Berlin calendar, like the day view, and count a recording on its start day.
func (a *App) storageOverview(w http.ResponseWriter, r *http.Request) {
	cameras, err := a.db.Cameras()
	if err != nil {
		fail(w, 500, "Speicherübersicht nicht lesbar")
		return
	}
	out := make([]storageCamera, len(cameras))
	position := make(map[string]int, len(cameras))
	for i, camera := range cameras {
		out[i] = storageCamera{ID: camera.ID, Name: camera.Name, Days: make([]storageDay, storageDays)}
		position[camera.ID] = i
	}
	rows, err := a.db.reader().QueryContext(r.Context(), `SELECT camera_id,COUNT(*),COALESCE(SUM(size),0),MIN(start),MAX(start+duration) FROM recordings WHERE codec!='jpeg' GROUP BY camera_id`)
	if err != nil {
		fail(w, 500, "Speicherübersicht nicht lesbar")
		return
	}
	var totalVideos int
	var totalBytes int64
	for rows.Next() {
		var id string
		var item storageCamera
		if err = rows.Scan(&id, &item.Videos, &item.Bytes, &item.Oldest, &item.Newest); err != nil {
			break
		}
		if i, ok := position[id]; ok {
			out[i].Videos, out[i].Bytes, out[i].Oldest, out[i].Newest = item.Videos, item.Bytes, item.Oldest, item.Newest
			totalVideos += item.Videos
			totalBytes += item.Bytes
		}
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		fail(w, 500, "Speicherübersicht nicht lesbar")
		return
	}
	today := time.Now().In(mustBerlin())
	for day := 0; day < storageDays; day++ {
		date := today.AddDate(0, 0, day-storageDays+1).Format("2006-01-02")
		from, to, err := dayBounds(date)
		if err != nil {
			fail(w, 500, "Speicherübersicht nicht lesbar")
			return
		}
		for i := range out {
			out[i].Days[day].Date = date
		}
		rows, err := a.db.reader().QueryContext(r.Context(), `SELECT camera_id,COUNT(*),COALESCE(SUM(size),0) FROM recordings WHERE start>=? AND start<? AND codec!='jpeg' GROUP BY camera_id`, float64(from.Unix()), float64(to.Unix()))
		if err != nil {
			fail(w, 500, "Speicherübersicht nicht lesbar")
			return
		}
		for rows.Next() {
			var id string
			var videos int
			var bytes int64
			if err = rows.Scan(&id, &videos, &bytes); err != nil {
				break
			}
			if i, ok := position[id]; ok {
				out[i].Days[day].Videos, out[i].Days[day].Bytes = videos, bytes
			}
		}
		if err == nil {
			err = rows.Err()
		}
		rows.Close()
		if err != nil {
			fail(w, 500, "Speicherübersicht nicht lesbar")
			return
		}
	}
	disks := a.recordingDisks(cameras)
	for i := range disks {
		disks[i].estimate(out, today)
	}
	jsonOut(w, 200, map[string]any{"disks": disks, "cameras": out, "videos": totalVideos, "bytes": totalBytes, "days": storageDays})
}

// storageDisk is one file system that holds recordings.
type storageDisk struct {
	Cameras []string `json:"cameras"`
	Free    uint64   `json:"free"`
	Total   uint64   `json:"total"`
	// DailyBytes is the mean volume per calendar day, 0 without enough history.
	DailyBytes int64 `json:"dailyBytes"`
	device     uint64
}

// storageMinDays is the shortest history an estimate is based on.
const storageMinDays = 3

// estimate averages the complete days since the first recorded day of the period.
// Today is still growing and would lower the mean.
func (d *storageDisk) estimate(cameras []storageCamera, today time.Time) {
	members := map[string]bool{}
	for _, id := range d.Cameras {
		members[id] = true
	}
	current := today.Format("2006-01-02")
	totals := map[string]int64{}
	first := ""
	for _, camera := range cameras {
		if !members[camera.ID] {
			continue
		}
		for _, day := range camera.Days {
			if day.Date >= current || day.Videos == 0 {
				continue
			}
			totals[day.Date] += day.Bytes
			if first == "" || day.Date < first {
				first = day.Date
			}
		}
	}
	if first == "" {
		return
	}
	days := 0
	for day := 0; day < storageDays; day++ {
		if date := today.AddDate(0, 0, -1-day).Format("2006-01-02"); date >= first {
			days++
		}
	}
	if days < storageMinDays {
		return
	}
	var sum int64
	for _, bytes := range totals {
		sum += bytes
	}
	d.DailyBytes = sum / int64(days)
}

// recordingDisks measures the file systems of the camera folders. Folders may live
// on different network shares; one that does not answer in time is left out.
func (a *App) recordingDisks(cameras []Camera) []storageDisk {
	type result struct {
		index int
		disk  storageDisk
		ok    bool
	}
	results := make(chan result, len(cameras))
	for i, camera := range cameras {
		go func() {
			device, free, total, err := diskUsage(a.root, camera.Folder)
			results <- result{i, storageDisk{Free: free, Total: total, device: device}, err == nil && total > 0}
		}()
	}
	found := make([]*storageDisk, len(cameras))
	timeout := time.NewTimer(2 * time.Second)
	defer timeout.Stop()
wait:
	for range cameras {
		select {
		case r := <-results:
			if r.ok {
				found[r.index] = &r.disk
			}
		case <-timeout.C:
			break wait
		}
	}
	out := []storageDisk{}
	position := map[uint64]int{}
	for i, disk := range found {
		if disk == nil {
			continue
		}
		at, ok := position[disk.device]
		if !ok {
			at = len(out)
			position[disk.device] = at
			out = append(out, *disk)
		}
		out[at].Cameras = append(out[at].Cameras, cameras[i].ID)
	}
	return out
}
