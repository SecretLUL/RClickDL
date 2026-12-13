package downloader

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"

	"rcdl-host/internal/platform"
)

const maxDirectGifBytes = 50 * 1024 * 1024 // 50 MiB safety cap for direct .gif image URLs

// isDirectGifURL returns true if the URL path clearly ends with .gif.
func isDirectGifURL(rawURL string) bool {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	return strings.HasSuffix(strings.ToLower(parsed.Path), ".gif")
}

// downloadDirectGif downloads a raw .gif image URL directly into tmpDir when yt-dlp is not needed.
func downloadDirectGif(ctx context.Context, rawURL string, tmpDir string) (string, string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", "", fmt.Errorf("HTTP %d while downloading GIF", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxDirectGifBytes+1))
	if err != nil {
		return "", "", err
	}
	if len(data) == 0 {
		return "", "", errors.New("empty GIF response")
	}
	if len(data) > maxDirectGifBytes {
		return "", "", errors.New("GIF exceeds 50 MB direct download limit")
	}
	if len(data) < 6 || (string(data[:6]) != "GIF87a" && string(data[:6]) != "GIF89a") {
		return "", "", errors.New("downloaded resource is not a valid GIF image")
	}

	baseName := "animation.gif"
	if parsed, err := url.Parse(rawURL); err == nil {
		cand := sanitizeGifFilename(path.Base(parsed.Path))
		if cand != "" {
			if !strings.HasSuffix(strings.ToLower(cand), ".gif") {
				cand += ".gif"
			}
			baseName = cand
		}
	}

	outPath := filepath.Join(tmpDir, baseName)
	if err := os.WriteFile(outPath, data, 0o644); err != nil {
		return "", "", err
	}
	title := strings.TrimSuffix(baseName, filepath.Ext(baseName))
	return outPath, title, nil
}

// convertVideoToGif converts a downloaded video clip into a high-quality looping animated GIF
// using ffmpeg's 2-stage palettegen + paletteuse filtergraph.
func convertVideoToGif(ctx context.Context, ffmpegBin string, inputPath string, tmpDir string) (string, error) {
	if strings.TrimSpace(ffmpegBin) == "" {
		return "", errors.New("ffmpeg not found. ffmpeg is required to convert video clips to GIF.")
	}

	// Already a real .gif? No conversion needed.
	if strings.EqualFold(filepath.Ext(inputPath), ".gif") {
		return inputPath, nil
	}

	base := strings.TrimSuffix(filepath.Base(inputPath), filepath.Ext(inputPath))
	if base == "" {
		base = "animation"
	}
	outPath := filepath.Join(tmpDir, base+".gif")

	convCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()

	filterGraph := "fps=15,scale='min(640,iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5"
	args := []string{
		"-y",
		"-hide_banner",
		"-loglevel", "error",
		"-i", inputPath,
		"-vf", filterGraph,
		"-loop", "0",
		outPath,
	}

	cmd := exec.CommandContext(convCtx, ffmpegBin, args...)
	platform.ConfigureCommand(cmd)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return "", fmt.Errorf("GIF conversion failed: %s", msg)
		}
		return "", fmt.Errorf("GIF conversion failed: %w", err)
	}

	info, err := os.Stat(outPath)
	if err != nil || info.Size() == 0 {
		return "", errors.New("GIF conversion produced an empty file")
	}
	return outPath, nil
}

func sanitizeGifFilename(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == "/" {
		return ""
	}
	replacer := strings.NewReplacer(
		"<", "_", ">", "_", ":", "_", "\"", "_", "/", "_", "\\", "_", "|", "_", "?", "_", "*", "_",
	)
	clean := strings.TrimSpace(replacer.Replace(name))
	if len(clean) > 120 {
		ext := filepath.Ext(clean)
		clean = clean[:120-len(ext)] + ext
	}
	return clean
}
