package viewer

import (
	"errors"
	"os"
	"syscall"
)

// diskUsage reports the file system of a folder: its device and the bytes that are
// available to the server and in total.
func diskUsage(root *os.Root, folder string) (device, free, total uint64, err error) {
	dir, err := root.Open(folder)
	if err != nil {
		return 0, 0, 0, err
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil {
		return 0, 0, 0, err
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, 0, 0, errors.New("Dateisystem nicht lesbar")
	}
	var usage syscall.Statfs_t
	if err = syscall.Fstatfs(int(dir.Fd()), &usage); err != nil {
		return 0, 0, 0, err
	}
	size := uint64(usage.Frsize)
	return uint64(stat.Dev), usage.Bavail * size, usage.Blocks * size, nil
}
