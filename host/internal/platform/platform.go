package platform

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"rcdl-host/internal/protocol"
)

// ResolveBinary finds a command binary using an optional custom path, PATH, and OS fallbacks.
func ResolveBinary(customPath string, defaultName string, extraCandidates []string) (string, bool) {
	trimmed := strings.TrimSpace(customPath)
	if trimmed != "" {
		expanded := ExpandPath(trimmed)
		if info, err := os.Stat(expanded); err == nil && !info.IsDir() {
			return expanded, true
		}
		if p, err := exec.LookPath(expanded); err == nil {
			return p, true
		}
	}

	if p, err := exec.LookPath(defaultName); err == nil {
		return p, true
	}

	for _, cand := range extraCandidates {
		if cand == "" {
			continue
		}
		if info, err := os.Stat(cand); err == nil && !info.IsDir() {
			return cand, true
		}
	}
	return "", false
}

// ExpandPath expands leading ~/ to the user's home directory.
func ExpandPath(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				return home
			}
			return filepath.Join(home, p[2:])
		}
	}
	return os.ExpandEnv(p)
}

// ProbeTool checks whether a CLI tool exists and captures its first version line.
func ProbeTool(customPath, defaultName string, versionArgs []string, extraCandidates []string) *protocol.ToolInfo {
	binPath, ok := ResolveBinary(customPath, defaultName, extraCandidates)
	if !ok {
		return &protocol.ToolInfo{
			Found: false,
			Name:  defaultName,
		}
	}

	info := &protocol.ToolInfo{
		Found: true,
		Name:  defaultName,
		Path:  binPath,
	}

	if len(versionArgs) > 0 {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, binPath, versionArgs...)
		ConfigureCommand(cmd)
		out, err := cmd.Output()
		if err == nil {
			line := firstNonEmptyLine(string(out))
			info.Version = line
		}
	}

	return info
}

// ProbeJSRuntime detects Deno or Node.js (used by modern yt-dlp for YouTube JS challenges).
func ProbeJSRuntime() *protocol.ToolInfo {
	for _, rt := range []struct {
		name string
		args []string
	}{
		{"deno", []string{"--version"}},
		{"node", []string{"--version"}},
	} {
		info := ProbeTool("", rt.name, rt.args, ExtraBinaryCandidates(rt.name))
		if info.Found {
			return info
		}
	}
	return &protocol.ToolInfo{Found: false}
}

func firstNonEmptyLine(s string) string {
	for _, line := range strings.Split(s, "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			if len(line) > 120 {
				return line[:120]
			}
			return line
		}
	}
	return ""
}
