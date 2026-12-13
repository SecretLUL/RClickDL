package downloader

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"rcdl-host/internal/protocol"
)

// ValidateURL ensures only safe http(s) URLs are ever forwarded to yt-dlp.
func ValidateURL(raw string) (string, error) {
	uStr := strings.TrimSpace(raw)
	if uStr == "" {
		return "", errors.New("missing download URL")
	}
	if strings.HasPrefix(uStr, "-") {
		return "", errors.New("invalid URL")
	}
	parsed, err := url.Parse(uStr)
	if err != nil {
		return "", errors.New("malformed URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", errors.New("unsupported URL scheme (only http/https allowed)")
	}
	if parsed.Host == "" {
		return "", errors.New("URL is missing host")
	}
	return uStr, nil
}

// IsAuthFirstPlatform returns true for platforms where yt-dlp commonly requires browser cookies immediately.
func IsAuthFirstPlatform(rawURL string) bool {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	authHosts := []string{
		"x.com",
		"twitter.com",
		"instagram.com",
		"tiktok.com",
	}
	for _, ah := range authHosts {
		if host == ah || strings.HasSuffix(host, "."+ah) {
			return true
		}
	}
	return false
}

// BuildArgs constructs the exact yt-dlp CLI arguments for a single-video or audio download job.
func BuildArgs(req *protocol.Request, tmpDir string, ffmpegPath string, cookieFile string, mediaIndex int) []string {
	if mediaIndex < 1 {
		mediaIndex = 1
	}

	args := []string{
		"--no-simulate",
		"--newline",
		"--progress",
		"--no-colors",
		"--no-mtime",
		"--windows-filenames",
		"--trim-filenames", "180",
		"--embed-metadata",
		"--no-playlist",
		"--playlist-items", strconv.Itoa(mediaIndex),
		"-P", tmpDir,
		"-o", "%(title).80B [%(id)s].%(ext)s",
		"--print", "before_dl:RCDL_META:%(title)s\t%(id)s\t%(extractor_key)s\t%(thumbnail)s",
		"--print", "after_move:RCDL_FINAL:%(filepath)s",
		"--progress-template", "download:RCDL_PROG:%(progress._percent_str)s\t%(progress._speed_str)s\t%(progress._eta_str)s",
		"--progress-template", "postprocess:RCDL_POST:%(progress.status)s\t%(progress.postprocessor)s",
	}

	if strings.TrimSpace(ffmpegPath) != "" {
		args = append(args, "--ffmpeg-location", ffmpegPath)
	}

	if strings.TrimSpace(cookieFile) != "" {
		args = append(args, "--cookies", cookieFile)
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "audio" {
		audioFmt := strings.ToLower(strings.TrimSpace(req.AudioFormat))
		switch audioFmt {
		case "m4a", "opus", "mp3":
		default:
			audioFmt = "mp3"
		}
		args = append(args,
			"-f", "ba/b",
			"-x",
			"--audio-format", audioFmt,
			"--audio-quality", "0",
		)
		if req.EmbedThumbnail {
			args = append(args,
				"--embed-thumbnail",
				"--convert-thumbnails", "jpg",
			)
		}
	} else {
		resCap := normalizeMaxResolution(req.MaxResolution)
		formatExpr := "bv*+ba/b"
		resSort := "res"
		if resCap != "" {
			formatExpr = fmt.Sprintf("bv*[height<=%s]+ba/b[height<=%s]/bv*+ba/b", resCap, resCap)
			resSort = "res:" + resCap
		}

		quality := strings.ToLower(strings.TrimSpace(req.VideoQuality))
		switch quality {
		case "max":
			args = append(args,
				"-f", formatExpr,
				"-S", fmt.Sprintf("%s,fps,ext:mp4:m4a", resSort),
				"--merge-output-format", "mp4",
			)
		case "original":
			args = append(args, "-f", formatExpr)
			if resCap != "" {
				args = append(args, "-S", resSort)
			}
		default: // "compatible"
			args = append(args,
				"-f", formatExpr,
				"-S", fmt.Sprintf("vcodec:h264,%s,acodec:m4a", resSort),
				"--merge-output-format", "mp4",
			)
		}
	}

	args = append(args, "--", req.URL)
	return args
}

func normalizeMaxResolution(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "2160", "1440", "1080", "720", "480":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return ""
	}
}
