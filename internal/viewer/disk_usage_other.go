//go:build !linux

package viewer

import (
	"errors"
	"os"
)

func diskUsage(_ *os.Root, _ string) (device, free, total uint64, err error) {
	return 0, 0, 0, errors.New("Speicherplatz wird nur unter Linux ermittelt")
}
