package downloader

import (
	"regexp"
	"strconv"
	"strings"
)

const (
	prefixMeta  = "RCDL_META:"
	prefixProg  = "RCDL_PROG:"
	prefixPost  = "RCDL_POST:"
	prefixFinal = "RCDL_FINAL:"
)

// MetaEvent holds extracted video metadata printed right before downloading.
type MetaEvent struct {
	Title        string
	ID           string
	Platform     string
	ThumbnailURL string
}

// ProgressEvent holds parsed yt-dlp download progress.
type ProgressEvent struct {
	Percent float64
	Speed   string
	ETA     string
}

// PostProcessEvent indicates ffmpeg merging or audio extraction.
type PostProcessEvent struct {
	Status        string
	Postprocessor string
}

// ParseMetaLine parses an RCDL_META line.
func ParseMetaLine(line string) (MetaEvent, bool) {
	if !strings.HasPrefix(line, prefixMeta) {
		return MetaEvent{}, false
	}
	parts := strings.Split(strings.TrimPrefix(line, prefixMeta), "\t")
	ev := MetaEvent{}
	if len(parts) > 0 {
		ev.Title = cleanNA(parts[0])
	}
	if len(parts) > 1 {
		ev.ID = cleanNA(parts[1])
	}
	if len(parts) > 2 {
		ev.Platform = cleanNA(parts[2])
	}
	if len(parts) > 3 {
		ev.ThumbnailURL = cleanNA(parts[3])
	}
	return ev, true
}

// ParseProgressLine parses an RCDL_PROG line.
func ParseProgressLine(line string) (ProgressEvent, bool) {
	if !strings.HasPrefix(line, prefixProg) {
		return ProgressEvent{}, false
	}
	parts := strings.Split(strings.TrimPrefix(line, prefixProg), "\t")
	ev := ProgressEvent{}
	if len(parts) > 0 {
		pStr := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(parts[0]), "%"))
		if v, err := strconv.ParseFloat(pStr, 64); err == nil {
			if v < 0 {
				v = 0
			}
			if v > 100 {
				v = 100
			}
			ev.Percent = v
		}
	}
	if len(parts) > 1 {
		ev.Speed = cleanNA(parts[1])
	}
	if len(parts) > 2 {
		ev.ETA = cleanNA(parts[2])
	}
	return ev, true
}

// ParsePostProcessLine parses an RCDL_POST line.
func ParsePostProcessLine(line string) (PostProcessEvent, bool) {
	if !strings.HasPrefix(line, prefixPost) {
		return PostProcessEvent{}, false
	}
	parts := strings.Split(strings.TrimPrefix(line, prefixPost), "\t")
	ev := PostProcessEvent{}
	if len(parts) > 0 {
		ev.Status = cleanNA(parts[0])
	}
	if len(parts) > 1 {
		ev.Postprocessor = cleanNA(parts[1])
	}
	return ev, true
}

// ParseFinalLine parses an RCDL_FINAL line containing the produced file path.
func ParseFinalLine(line string) (string, bool) {
	if !strings.HasPrefix(line, prefixFinal) {
		return "", false
	}
	p := strings.TrimSpace(strings.TrimPrefix(line, prefixFinal))
	if p == "" || p == "NA" {
		return "", false
	}
	return p, true
}

func cleanNA(s string) string {
	s = strings.TrimSpace(s)
	if s == "" || s == "NA" || s == "None" || s == "Unknown" {
		return ""
	}
	return s
}

var authRetryPattern = regexp.MustCompile(`(?i)(sign in|log\s?in|cookies|confirm your age|age[- ]restricted|not a bot|private video|members[- ]only|nsfw|sensitive|adult|http error 40[13]|forbidden|unauthorized|login required|authentication)`)

// ShouldRetryWithCookies checks whether yt-dlp stderr indicates an auth, age-gate, or bot-check failure.
func ShouldRetryWithCookies(stderr string) bool {
	return authRetryPattern.MatchString(stderr)
}

// SummarizeError extracts the most useful concise error line from yt-dlp stderr.
func SummarizeError(stderr string, fallback string) string {
	lines := strings.Split(stderr, "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if strings.HasPrefix(line, "ERROR:") {
			msg := strings.TrimSpace(strings.TrimPrefix(line, "ERROR:"))
			if len(msg) > 240 {
				return msg[:240] + "…"
			}
			return msg
		}
	}
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line != "" && !strings.HasPrefix(line, "WARNING:") {
			if len(line) > 240 {
				return line[:240] + "…"
			}
			return line
		}
	}
	return fallback
}
