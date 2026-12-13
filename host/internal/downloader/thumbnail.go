package downloader

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"os/exec"
	"strings"
	"time"

	"rcdl-host/internal/platform"
)

const (
	maxThumbnailBytes      = 32 * 1024 // 32 KiB max JPEG stored per history item
	maxRemoteThumbDownload = 2 * 1024 * 1024
)

// generateThumbnailDataURL creates a compact, self-contained JPEG data URI preview
// directly from the downloaded media file (or falls back to the reported thumbnail URL).
// Always non-fatal: returns "" if thumbnail extraction is unavailable.
func generateThumbnailDataURL(parentCtx context.Context, ffmpegBin string, mediaPath string, thumbnailURL string) string {
	// 1. Primary: extract a scaled JPEG frame/cover directly from the downloaded file via ffmpeg.
	if ffmpegBin != "" && strings.TrimSpace(mediaPath) != "" {
		// Try 1 second in first (avoids black intro frame on videos); fall back to frame 0
		// for very short clips or audio files with embedded cover art.
		for _, seekArgs := range [][]string{{"-ss", "00:00:01"}, {}} {
			args := append([]string{"-hide_banner", "-loglevel", "error"}, seekArgs...)
			args = append(args,
				"-i", mediaPath,
				"-an",
				"-frames:v", "1",
				"-vf", "scale=160:-2:force_original_aspect_ratio=decrease",
				"-q:v", "6",
				"-f", "image2pipe",
				"-vcodec", "mjpeg",
				"pipe:1",
			)
			if jpegBytes := runFfmpegThumb(parentCtx, ffmpegBin, args, nil); isValidCompactJPEG(jpegBytes) {
				return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpegBytes)
			}
		}
	}

	// 2. Fallback: fetch the remote thumbnail URL reported by yt-dlp and downscale via ffmpeg.
	if validURL, err := ValidateURL(thumbnailURL); err == nil {
		rawBytes, contentType := fetchRemoteThumbnail(parentCtx, validURL)
		if len(rawBytes) > 0 {
			if ffmpegBin != "" {
				args := []string{
					"-hide_banner", "-loglevel", "error",
					"-i", "pipe:0",
					"-frames:v", "1",
					"-vf", "scale=160:-2:force_original_aspect_ratio=decrease",
					"-q:v", "6",
					"-f", "image2pipe",
					"-vcodec", "mjpeg",
					"pipe:1",
				}
				if jpegBytes := runFfmpegThumb(parentCtx, ffmpegBin, args, rawBytes); isValidCompactJPEG(jpegBytes) {
					return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpegBytes)
				}
			}
			// If ffmpeg is absent and the remote image is already small, pass it through safely.
			if len(rawBytes) <= maxThumbnailBytes && strings.HasPrefix(contentType, "image/") {
				return "data:" + contentType + ";base64," + base64.StdEncoding.EncodeToString(rawBytes)
			}
		}
	}

	return ""
}

func runFfmpegThumb(parentCtx context.Context, ffmpegBin string, args []string, stdinBytes []byte) []byte {
	ctx, cancel := context.WithTimeout(parentCtx, 4*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, ffmpegBin, args...)
	platform.ConfigureCommand(cmd)
	if len(stdinBytes) > 0 {
		cmd.Stdin = bytes.NewReader(stdinBytes)
	}

	var out bytes.Buffer
	cmd.Stdout = &limitedWriter{buf: &out, max: maxThumbnailBytes + 1}
	if err := cmd.Run(); err != nil {
		return nil
	}
	return out.Bytes()
}

func fetchRemoteThumbnail(parentCtx context.Context, rawURL string) ([]byte, string) {
	ctx, cancel := context.WithTimeout(parentCtx, 3*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, ""
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, ""
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, ""
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxRemoteThumbDownload))
	if err != nil || len(data) == 0 {
		return nil, ""
	}

	ct := http.DetectContentType(data)
	switch ct {
	case "image/jpeg", "image/png", "image/webp":
		return data, ct
	default:
		return data, ""
	}
}

func isValidCompactJPEG(b []byte) bool {
	return len(b) > 2 && len(b) <= maxThumbnailBytes && b[0] == 0xFF && b[1] == 0xD8
}

type limitedWriter struct {
	buf *bytes.Buffer
	max int
}

func (w *limitedWriter) Write(p []byte) (int, error) {
	rem := w.max - w.buf.Len()
	if rem > 0 {
		if len(p) <= rem {
			_, _ = w.buf.Write(p)
		} else {
			_, _ = w.buf.Write(p[:rem])
		}
	}
	return len(p), nil
}
