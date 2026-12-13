//go:build windows

package platform

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

const createNoWindow = 0x08000000

var (
	shell32                  = syscall.NewLazyDLL("shell32.dll")
	ole32                    = syscall.NewLazyDLL("ole32.dll")
	procSHGetKnownFolderPath = shell32.NewProc("SHGetKnownFolderPath")
	procCoTaskMemFree        = ole32.NewProc("CoTaskMemFree")
)

// FOLDERID_Downloads = {374DE290-123F-4565-9164-39C4925E467B}
type guid struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

var folderIDDownloads = guid{
	Data1: 0x374DE290,
	Data2: 0x123F,
	Data3: 0x4565,
	Data4: [8]byte{0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B},
}

// ConfigureCommand prevents child CLI tools (yt-dlp, ffmpeg) from flashing console windows on Windows.
func ConfigureCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: createNoWindow,
	}
}

// DefaultDownloadsDir resolves the user's real Windows Downloads Known Folder.
func DefaultDownloadsDir() string {
	var pathPtr *uint16
	r1, _, _ := procSHGetKnownFolderPath.Call(
		uintptr(unsafe.Pointer(&folderIDDownloads)),
		0,
		0,
		uintptr(unsafe.Pointer(&pathPtr)),
	)
	if r1 == 0 && pathPtr != nil {
		defer procCoTaskMemFree.Call(uintptr(unsafe.Pointer(pathPtr)))
		if resolved := utf16PtrToString(pathPtr); resolved != "" {
			return resolved
		}
	}

	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, "Downloads")
	}
	return "."
}

func utf16PtrToString(p *uint16) string {
	if p == nil {
		return ""
	}
	var buf []uint16
	for ptr := p; ; ptr = (*uint16)(unsafe.Add(unsafe.Pointer(ptr), 2)) {
		ch := *ptr
		if ch == 0 {
			break
		}
		buf = append(buf, ch)
		if len(buf) > 32768 {
			break
		}
	}
	return syscall.UTF16ToString(buf)
}

// ExtraBinaryCandidates returns common Windows locations for winget, scoop, chocolatey, and RClickDL installs.
func ExtraBinaryCandidates(name string) []string {
	exe := name
	if filepath.Ext(exe) == "" {
		exe = name + ".exe"
	}
	localAppData := os.Getenv("LOCALAPPDATA")
	userProfile := os.Getenv("USERPROFILE")

	var out []string
	if localAppData != "" {
		out = append(out,
			filepath.Join(localAppData, "RClickDL", "bin", exe),
			filepath.Join(localAppData, "Microsoft", "WinGet", "Links", exe),
		)
	}
	if userProfile != "" {
		out = append(out,
			filepath.Join(userProfile, "scoop", "shims", exe),
			filepath.Join(userProfile, ".deno", "bin", exe),
		)
	}
	out = append(out, filepath.Join(`C:\ProgramData\chocolatey\bin`, exe))
	return out
}

// RevealFile opens Windows Explorer and selects the downloaded file.
// Go's default argument escaping wraps `/select,C:\a b.mp4` as `"/select,C:\a b.mp4"`,
// which explorer.exe fails to parse and falls back to opening Documents.
// Setting SysProcAttr.CmdLine preserves the exact `/select,"<path>"` syntax explorer expects.
func RevealFile(targetPath string) error {
	clean, err := filepath.Abs(filepath.Clean(targetPath))
	if err != nil {
		clean = filepath.Clean(targetPath)
	}
	if _, err := os.Stat(clean); err != nil {
		// Fall back to opening parent folder if the file was moved/deleted.
		return OpenFolder(filepath.Dir(clean))
	}
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CmdLine: fmt.Sprintf(`explorer.exe /select,"%s"`, clean),
	}
	return cmd.Start()
}

// OpenFolder opens a folder in Windows Explorer.
func OpenFolder(folderPath string) error {
	clean, err := filepath.Abs(filepath.Clean(folderPath))
	if err != nil {
		clean = filepath.Clean(folderPath)
	}
	info, err := os.Stat(clean)
	if err != nil {
		return fmt.Errorf("folder does not exist: %w", err)
	}
	if !info.IsDir() {
		clean = filepath.Dir(clean)
	}
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CmdLine: fmt.Sprintf(`explorer.exe "%s"`, clean),
	}
	return cmd.Start()
}
