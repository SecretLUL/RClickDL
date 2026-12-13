//go:build !windows

package platform

import (
	"bufio"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// ConfigureCommand is a no-op on POSIX platforms.
func ConfigureCommand(cmd *exec.Cmd) {}

// DefaultDownloadsDir resolves XDG_DOWNLOAD_DIR from env or ~/.config/user-dirs.dirs, falling back to ~/Downloads.
func DefaultDownloadsDir() string {
	home, _ := os.UserHomeDir()

	if envDir := strings.TrimSpace(os.Getenv("XDG_DOWNLOAD_DIR")); envDir != "" {
		return expandXDGHome(envDir, home)
	}

	if home != "" {
		configHome := strings.TrimSpace(os.Getenv("XDG_CONFIG_HOME"))
		if configHome == "" {
			configHome = filepath.Join(home, ".config")
		}
		if dir := parseUserDirsDownload(filepath.Join(configHome, "user-dirs.dirs"), home); dir != "" {
			return dir
		}
		return filepath.Join(home, "Downloads")
	}

	return "."
}

func parseUserDirsDownload(filePath, home string) string {
	f, err := os.Open(filePath)
	if err != nil {
		return ""
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "#") || !strings.HasPrefix(line, "XDG_DOWNLOAD_DIR=") {
			continue
		}
		val := strings.TrimPrefix(line, "XDG_DOWNLOAD_DIR=")
		val = strings.Trim(val, `"'`)
		return expandXDGHome(val, home)
	}
	return ""
}

func expandXDGHome(val, home string) string {
	if home == "" {
		return val
	}
	val = strings.ReplaceAll(val, "$HOME", home)
	val = strings.ReplaceAll(val, "${HOME}", home)
	return filepath.Clean(val)
}

// ExtraBinaryCandidates returns common Linux/macOS binary locations outside minimal desktop PATHs.
func ExtraBinaryCandidates(name string) []string {
	home, _ := os.UserHomeDir()
	var out []string
	if home != "" {
		out = append(out,
			filepath.Join(home, ".local", "lib", "rclickdl", "bin", name),
			filepath.Join(home, ".local", "bin", name),
			filepath.Join(home, ".deno", "bin", name),
		)
	}
	out = append(out,
		filepath.Join("/usr/local/bin", name),
		filepath.Join("/usr/bin", name),
		filepath.Join("/snap/bin", name),
	)
	return out
}

// RevealFile highlights a file using freedesktop FileManager1 D-Bus interface, falling back to xdg-open on its directory.
func RevealFile(targetPath string) error {
	clean, err := filepath.Abs(filepath.Clean(targetPath))
	if err != nil {
		clean = filepath.Clean(targetPath)
	}

	if _, err := os.Stat(clean); err == nil {
		if dbusBin, err := exec.LookPath("dbus-send"); err == nil {
			fileURI := (&url.URL{Scheme: "file", Path: clean}).String()
			cmd := exec.Command(
				dbusBin,
				"--session",
				"--dest=org.freedesktop.FileManager1",
				"--type=method_call",
				"/org/freedesktop/FileManager1",
				"org.freedesktop.FileManager1.ShowItems",
				"array:string:"+fileURI,
				"string:",
			)
			if err := cmd.Run(); err == nil {
				return nil
			}
		}
	}
	return OpenFolder(filepath.Dir(clean))
}

// OpenFolder opens a folder with xdg-open.
func OpenFolder(folderPath string) error {
	clean := filepath.Clean(folderPath)
	info, err := os.Stat(clean)
	if err != nil {
		return fmt.Errorf("folder does not exist: %w", err)
	}
	if !info.IsDir() {
		clean = filepath.Dir(clean)
	}
	cmd := exec.Command("xdg-open", clean)
	return cmd.Start()
}
