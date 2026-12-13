package downloader

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"rcdl-host/internal/platform"
	"rcdl-host/internal/protocol"
)

const defaultMaxConcurrent = 3

// Manager orchestrates concurrent yt-dlp downloads, cancellations, cookie retries, and atomic file moves.
type Manager struct {
	writer *protocol.Writer

	mu       sync.Mutex
	jobs     map[string]context.CancelFunc
	moveMu   sync.Mutex
	sem      chan struct{}
	baseCtx  context.Context
	baseStop context.CancelFunc
}

// NewManager creates a download manager bound to a Native Messaging response writer.
func NewManager(writer *protocol.Writer, maxConcurrent int) *Manager {
	if maxConcurrent < 1 {
		maxConcurrent = defaultMaxConcurrent
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Manager{
		writer:   writer,
		jobs:     make(map[string]context.CancelFunc),
		sem:      make(chan struct{}, maxConcurrent),
		baseCtx:  ctx,
		baseStop: cancel,
	}
}

// Shutdown cancels all running downloads gracefully.
func (m *Manager) Shutdown() {
	m.baseStop()
	m.mu.Lock()
	for _, cancel := range m.jobs {
		cancel()
	}
	m.mu.Unlock()
}

// Cancel stops a specific download job by ID.
func (m *Manager) Cancel(id string) bool {
	m.mu.Lock()
	cancel, ok := m.jobs[id]
	m.mu.Unlock()
	if ok && cancel != nil {
		cancel()
		return true
	}
	return false
}

// Start enqueues a download job and executes it asynchronously.
func (m *Manager) Start(req *protocol.Request) {
	if req.ID == "" {
		req.ID = fmt.Sprintf("job-%d", time.Now().UnixNano())
	}
	if req.Mode == "" {
		req.Mode = "video"
	}

	validURL, err := ValidateURL(req.URL)
	if err != nil {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "INVALID_URL",
			Error: err.Error(),
		})
		return
	}
	req.URL = validURL

	jobCtx, cancel := context.WithCancel(m.baseCtx)
	m.mu.Lock()
	m.jobs[req.ID] = cancel
	m.mu.Unlock()

	_ = m.writer.Send(protocol.Response{
		Type: "download_queued",
		ID:   req.ID,
		URL:  req.URL,
		Mode: req.Mode,
	})

	go func() {
		defer func() {
			cancel()
			m.mu.Lock()
			delete(m.jobs, req.ID)
			m.mu.Unlock()
		}()

		select {
		case m.sem <- struct{}{}:
			defer func() { <-m.sem }()
		case <-jobCtx.Done():
			_ = m.writer.Send(protocol.Response{
				Type:      "download_error",
				ID:        req.ID,
				Cancelled: true,
				Code:      "CANCELLED",
				Error:     "Download cancelled",
			})
			return
		}

		m.runJob(jobCtx, req)
	}()
}

func (m *Manager) runJob(ctx context.Context, req *protocol.Request) {
	ytdlpBin, ok := platform.ResolveBinary(req.YtdlpPath, "yt-dlp", platform.ExtraBinaryCandidates("yt-dlp"))
	if !ok {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "MISSING_YTDLP",
			Error: "yt-dlp not found. Run the RClickDL installer or set the yt-dlp path in Settings.",
		})
		return
	}

	ffmpegBin, hasFfmpeg := platform.ResolveBinary(req.FfmpegPath, "ffmpeg", platform.ExtraBinaryCandidates("ffmpeg"))
	if req.Mode == "audio" && !hasFfmpeg {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "MISSING_FFMPEG",
			Error: "ffmpeg not found. ffmpeg is required for audio conversion.",
		})
		return
	}
	if req.Mode == "gif" && !hasFfmpeg && !isDirectGifURL(req.URL) {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "MISSING_FFMPEG",
			Error: "ffmpeg not found. ffmpeg is required to convert video clips to animated GIF.",
		})
		return
	}

	targetDir := strings.TrimSpace(req.OutputDir)
	if targetDir == "" {
		targetDir = platform.DefaultDownloadsDir()
	} else {
		targetDir = platform.ExpandPath(targetDir)
	}
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "OUTPUT_DIR_ERROR",
			Error: fmt.Sprintf("Cannot access output folder %q: %v", targetDir, err),
		})
		return
	}

	// Fast path for raw .gif image URLs (e.g. Giphy / Imgur / direct <img src="*.gif">).
	if req.Mode == "gif" && isDirectGifURL(req.URL) {
		if m.handleDirectGifJob(ctx, req, ffmpegBin, targetDir) {
			return
		}
	}

	cookiePolicy := strings.ToLower(strings.TrimSpace(req.CookiePolicy))
	if cookiePolicy == "" {
		cookiePolicy = "smart"
	}

	hasCookies := strings.TrimSpace(req.CookiesTxt) != ""
	useCookiesFirst := false
	switch cookiePolicy {
	case "always":
		useCookiesFirst = hasCookies
	case "never":
		useCookiesFirst = false
	default: // "smart"
		useCookiesFirst = hasCookies && (req.UseCookiesInitial || IsAuthFirstPlatform(req.URL))
	}

	mediaIndex := req.MediaIndex
	if mediaIndex < 1 {
		mediaIndex = 1
	}

	res := m.executeAttempt(ctx, req, ytdlpBin, ffmpegBin, targetDir, useCookiesFirst, mediaIndex)

	// If a carousel/multi-video mediaIndex > 1 yielded no output file (e.g., mixed photo+video carousel),
	// fall back cleanly to item 1 while preserving strict single-video semantics.
	if res.err == nil && res.producedPath == "" && mediaIndex > 1 && ctx.Err() == nil {
		res = m.executeAttempt(ctx, req, ytdlpBin, ffmpegBin, targetDir, useCookiesFirst, 1)
	}

	// Smart cookie retry: if attempt 1 ran without cookies and failed with an auth/age/bot error, retry with cookies.
	if res.err != nil && !useCookiesFirst && cookiePolicy == "smart" && hasCookies && ctx.Err() == nil && ShouldRetryWithCookies(res.stderr) {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_progress",
			ID:    req.ID,
			Stage: "retrying_cookies",
			Title: res.title,
		})
		res = m.executeAttempt(ctx, req, ytdlpBin, ffmpegBin, targetDir, true, mediaIndex)
		if res.err == nil && res.producedPath == "" && mediaIndex > 1 && ctx.Err() == nil {
			res = m.executeAttempt(ctx, req, ytdlpBin, ffmpegBin, targetDir, true, 1)
		}
	}

	if ctx.Err() != nil {
		_ = m.writer.Send(protocol.Response{
			Type:      "download_error",
			ID:        req.ID,
			Cancelled: true,
			Code:      "CANCELLED",
			Error:     "Download cancelled",
		})
		return
	}

	if res.err != nil {
		code := "DOWNLOAD_FAILED"
		if ShouldRetryWithCookies(res.stderr) {
			code = "AUTH_REQUIRED"
		}
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  code,
			Error: SummarizeError(res.stderr, res.err.Error()),
		})
		return
	}

	if res.producedPath == "" {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "NO_VIDEO_FOUND",
			Error: "No downloadable video file was produced for this link.",
		})
		return
	}

	producedPath := res.producedPath
	if req.Mode == "gif" && !strings.EqualFold(filepath.Ext(producedPath), ".gif") {
		_ = m.writer.Send(protocol.Response{
			Type:    "download_progress",
			ID:      req.ID,
			Stage:   "converting_gif",
			Percent: 99,
			Title:   res.title,
		})
		gifPath, convErr := convertVideoToGif(ctx, ffmpegBin, producedPath, res.tmpDir)
		if convErr != nil {
			if res.tmpDir != "" {
				_ = os.RemoveAll(res.tmpDir)
			}
			_ = m.writer.Send(protocol.Response{
				Type:  "download_error",
				ID:    req.ID,
				Code:  "GIF_CONVERSION_FAILED",
				Error: convErr.Error(),
			})
			return
		}
		producedPath = gifPath
	}

	finalPath, err := m.moveToTargetDir(producedPath, targetDir)
	// Always remove temporary job directory now that the file was moved.
	if res.tmpDir != "" {
		_ = os.RemoveAll(res.tmpDir)
	}
	if err != nil {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "MOVE_FAILED",
			Error: fmt.Sprintf("Downloaded file could not be saved: %v", err),
		})
		return
	}

	title := res.title
	if title == "" {
		base := filepath.Base(finalPath)
		title = strings.TrimSuffix(base, filepath.Ext(base))
	}

	thumbnail := generateThumbnailDataURL(ctx, ffmpegBin, finalPath, res.thumbnailURL)

	_ = m.writer.Send(protocol.Response{
		Type:        "download_complete",
		ID:          req.ID,
		FilePath:    finalPath,
		FileName:    filepath.Base(finalPath),
		Title:       title,
		Mode:        req.Mode,
		Thumbnail:   thumbnail,
		UsedCookies: res.usedCookies,
	})
}

type attemptResult struct {
	producedPath string
	tmpDir       string
	title        string
	platform     string
	thumbnailURL string
	stderr       string
	usedCookies  bool
	err          error
}

func (m *Manager) executeAttempt(
	ctx context.Context,
	req *protocol.Request,
	ytdlpBin string,
	ffmpegBin string,
	targetDir string,
	useCookies bool,
	mediaIndex int,
) attemptResult {
	res := attemptResult{usedCookies: useCookies}

	tmpDir, err := os.MkdirTemp(targetDir, ".rcdl-tmp-*")
	if err != nil {
		res.err = fmt.Errorf("create temp dir: %w", err)
		return res
	}
	res.tmpDir = tmpDir
	keepTmpDir := false
	defer func() {
		if !keepTmpDir {
			_ = os.RemoveAll(tmpDir)
		}
	}()

	var cookieFile string
	if useCookies && strings.TrimSpace(req.CookiesTxt) != "" {
		cf, err := writeTempCookieFile(req.CookiesTxt)
		if err == nil {
			cookieFile = cf
			defer os.Remove(cf)
		}
	}

	args := BuildArgs(req, tmpDir, ffmpegBin, cookieFile, mediaIndex)
	cmd := exec.CommandContext(ctx, ytdlpBin, args...)
	platform.ConfigureCommand(cmd)

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		res.err = err
		return res
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		res.err = err
		return res
	}

	if err := cmd.Start(); err != nil {
		res.err = err
		return res
	}

	_ = m.writer.Send(protocol.Response{
		Type:        "download_started",
		ID:          req.ID,
		URL:         req.URL,
		Mode:        req.Mode,
		UsedCookies: useCookies,
	})

	var stderrBuf bytes.Buffer
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(&stderrBuf, io.LimitReader(stderrPipe, 256*1024))
	}()

	var lastProgressSent time.Time
	scanner := bufio.NewScanner(stdoutPipe)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}

		if meta, ok := ParseMetaLine(line); ok {
			if meta.Title != "" {
				res.title = meta.Title
			}
			if meta.Platform != "" {
				res.platform = meta.Platform
			}
			if meta.ThumbnailURL != "" {
				res.thumbnailURL = meta.ThumbnailURL
			}
			_ = m.writer.Send(protocol.Response{
				Type:        "download_started",
				ID:          req.ID,
				URL:         req.URL,
				Mode:        req.Mode,
				Title:       res.title,
				Platform:    res.platform,
				UsedCookies: useCookies,
			})
			continue
		}

		if prog, ok := ParseProgressLine(line); ok {
			now := time.Now()
			if prog.Percent >= 100 || now.Sub(lastProgressSent) >= 200*time.Millisecond {
				lastProgressSent = now
				_ = m.writer.Send(protocol.Response{
					Type:    "download_progress",
					ID:      req.ID,
					Stage:   "downloading",
					Percent: prog.Percent,
					Speed:   prog.Speed,
					ETA:     prog.ETA,
					Title:   res.title,
				})
			}
			continue
		}

		if post, ok := ParsePostProcessLine(line); ok {
			if post.Status == "started" || post.Status == "processing" {
				_ = m.writer.Send(protocol.Response{
					Type:    "download_progress",
					ID:      req.ID,
					Stage:   "merging",
					Percent: 99,
					Title:   res.title,
				})
			}
			continue
		}

		if finalPath, ok := ParseFinalLine(line); ok {
			res.producedPath = finalPath
			continue
		}
	}

	wg.Wait()
	waitErr := cmd.Wait()
	res.stderr = stderrBuf.String()

	if waitErr != nil {
		res.err = waitErr
		return res
	}

	// Verify produced path exists, otherwise scan tmpDir for the output media file.
	if res.producedPath == "" || !fileExists(res.producedPath) {
		if found := findProducedFile(tmpDir); found != "" {
			res.producedPath = found
		}
	}

	if res.producedPath != "" {
		keepTmpDir = true
	}
	return res
}

// moveToTargetDir moves the finished file into targetDir atomically, avoiding overwrites with " (1)", " (2)", etc.
func (m *Manager) moveToTargetDir(srcPath, targetDir string) (string, error) {
	m.moveMu.Lock()
	defer m.moveMu.Unlock()

	base := filepath.Base(srcPath)
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)

	dest := filepath.Join(targetDir, base)
	for i := 1; fileExists(dest); i++ {
		dest = filepath.Join(targetDir, fmt.Sprintf("%s (%d)%s", stem, i, ext))
		if i > 9999 {
			return "", errors.New("too many duplicate files with same name")
		}
	}

	if err := os.Rename(srcPath, dest); err != nil {
		// Fallback copy + remove in case rename ever crosses mount points.
		if err := copyFile(srcPath, dest); err != nil {
			return "", err
		}
		_ = os.Remove(srcPath)
	}
	return dest, nil
}

func (m *Manager) handleDirectGifJob(ctx context.Context, req *protocol.Request, ffmpegBin string, targetDir string) bool {
	tmpDir, err := os.MkdirTemp(targetDir, ".rcdl-tmp-*")
	if err != nil {
		return false
	}
	defer os.RemoveAll(tmpDir)

	_ = m.writer.Send(protocol.Response{
		Type: "download_started",
		ID:   req.ID,
		URL:  req.URL,
		Mode: "gif",
	})

	gifPath, title, err := downloadDirectGif(ctx, req.URL, tmpDir)
	if err != nil {
		// Fall back to yt-dlp if the URL didn't serve a raw GIF image directly.
		return false
	}

	finalPath, err := m.moveToTargetDir(gifPath, targetDir)
	if err != nil {
		_ = m.writer.Send(protocol.Response{
			Type:  "download_error",
			ID:    req.ID,
			Code:  "MOVE_FAILED",
			Error: fmt.Sprintf("Downloaded GIF could not be saved: %v", err),
		})
		return true
	}

	thumb := generateThumbnailDataURL(ctx, ffmpegBin, finalPath, "")
	_ = m.writer.Send(protocol.Response{
		Type:      "download_complete",
		ID:        req.ID,
		FilePath:  finalPath,
		FileName:  filepath.Base(finalPath),
		Title:     title,
		Mode:      "gif",
		Thumbnail: thumb,
	})
	return true
}

func writeTempCookieFile(content string) (string, error) {
	f, err := os.CreateTemp("", "rcdl-cookies-*.txt")
	if err != nil {
		return "", err
	}
	path := f.Name()
	_ = f.Chmod(0o600)
	if _, err := f.WriteString(content); err != nil {
		_ = f.Close()
		_ = os.Remove(path)
		return "", err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return path, nil
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

func findProducedFile(dir string) string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	var bestPath string
	var bestSize int64 = -1
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		lower := strings.ToLower(name)
		if strings.HasSuffix(lower, ".part") || strings.HasSuffix(lower, ".ytdl") || strings.HasSuffix(lower, ".temp") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.Size() > bestSize {
			bestSize = info.Size()
			bestPath = filepath.Join(dir, name)
		}
	}
	return bestPath
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer out.Close()

	if _, err := io.Copy(out, in); err != nil {
		return err
	}
	return out.Sync()
}
