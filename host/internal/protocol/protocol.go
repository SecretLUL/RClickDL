package protocol

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
)

// MaxIncomingBytes protects against malformed length headers on stdin.
const MaxIncomingBytes = 16 * 1024 * 1024 // 16 MiB

// MaxOutgoingBytes enforces Firefox's 1 MiB host->browser Native Messaging limit.
const MaxOutgoingBytes = 1024 * 1024

// Request is a JSON message sent from the Firefox extension to rcdl-host.
type Request struct {
	Type  string `json:"type"`
	ReqID string `json:"reqId,omitempty"`

	// Download fields
	ID                string `json:"id,omitempty"`
	URL               string `json:"url,omitempty"`
	PageURL           string `json:"pageUrl,omitempty"`
	Mode              string `json:"mode,omitempty"`          // "video" | "audio" | "gif"
	VideoQuality      string `json:"videoQuality,omitempty"`  // "compatible" | "max" | "original"
	MaxResolution     string `json:"maxResolution,omitempty"` // "best" | "2160" | "1440" | "1080" | "720" | "480"
	AudioFormat       string `json:"audioFormat,omitempty"`   // "mp3" | "m4a" | "opus"
	EmbedThumbnail    bool   `json:"embedThumbnail,omitempty"`
	MediaIndex        int    `json:"mediaIndex,omitempty"`   // 1-based index for carousels / multi-video posts
	OutputDir         string `json:"outputDir,omitempty"`
	CookiePolicy      string `json:"cookiePolicy,omitempty"` // "smart" | "always" | "never"
	UseCookiesInitial bool   `json:"useCookiesInitial,omitempty"`
	CookiesTxt        string `json:"cookiesTxt,omitempty"`
	YtdlpPath         string `json:"ytdlpPath,omitempty"`
	FfmpegPath        string `json:"ffmpegPath,omitempty"`
	MaxConcurrent     int    `json:"maxConcurrent,omitempty"`

	// File/folder action fields
	Path string `json:"path,omitempty"`
}

// ToolInfo describes a local dependency binary (yt-dlp, ffmpeg, JS runtime).
type ToolInfo struct {
	Found   bool   `json:"found"`
	Name    string `json:"name,omitempty"`
	Path    string `json:"path,omitempty"`
	Version string `json:"version,omitempty"`
}

// Response is a JSON message sent from rcdl-host back to the Firefox extension.
type Response struct {
	Type  string `json:"type"`
	ReqID string `json:"reqId,omitempty"`
	OK    bool   `json:"ok,omitempty"`

	// Ping / health fields
	HostVersion  string    `json:"hostVersion,omitempty"`
	OS           string    `json:"os,omitempty"`
	Arch         string    `json:"arch,omitempty"`
	DownloadsDir string    `json:"downloadsDir,omitempty"`
	Ytdlp        *ToolInfo `json:"ytdlp,omitempty"`
	Ffmpeg       *ToolInfo `json:"ffmpeg,omitempty"`
	JSRuntime    *ToolInfo `json:"jsRuntime,omitempty"`

	// Download lifecycle fields
	ID          string  `json:"id,omitempty"`
	URL         string  `json:"url,omitempty"`
	Mode        string  `json:"mode,omitempty"`
	Title       string  `json:"title,omitempty"`
	Platform    string  `json:"platform,omitempty"`
	Stage       string  `json:"stage,omitempty"` // "queued" | "downloading" | "merging" | "retrying_cookies"
	Percent     float64 `json:"percent,omitempty"`
	Speed       string  `json:"speed,omitempty"`
	ETA         string  `json:"eta,omitempty"`
	FilePath    string  `json:"filePath,omitempty"`
	FileName    string  `json:"fileName,omitempty"`
	Thumbnail   string  `json:"thumbnail,omitempty"`
	UsedCookies bool    `json:"usedCookies,omitempty"`
	Cancelled   bool    `json:"cancelled,omitempty"`
	Code        string  `json:"code,omitempty"`
	Error       string  `json:"error,omitempty"`
}

// Reader reads length-prefixed Native Messaging JSON frames.
type Reader struct {
	r io.Reader
}

// NewReader wraps an io.Reader (typically os.Stdin).
func NewReader(r io.Reader) *Reader {
	return &Reader{r: r}
}

// ReadMessage reads a single Native Messaging frame. Returns io.EOF on clean close.
func (rd *Reader) ReadMessage() (*Request, error) {
	var length uint32
	if err := binary.Read(rd.r, binary.NativeEndian, &length); err != nil {
		return nil, err
	}
	if length == 0 {
		return nil, errors.New("empty native message frame")
	}
	if length > MaxIncomingBytes {
		return nil, fmt.Errorf("incoming message too large: %d bytes", length)
	}

	buf := make([]byte, length)
	if _, err := io.ReadFull(rd.r, buf); err != nil {
		return nil, err
	}

	var req Request
	if err := json.Unmarshal(buf, &req); err != nil {
		return nil, fmt.Errorf("invalid JSON request: %w", err)
	}
	return &req, nil
}

// Writer writes thread-safe length-prefixed Native Messaging JSON frames.
type Writer struct {
	mu sync.Mutex
	w  io.Writer
}

// NewWriter wraps an io.Writer (typically os.Stdout).
func NewWriter(w io.Writer) *Writer {
	return &Writer{w: w}
}

// Send encodes and writes a Response frame safely across goroutines.
func (wr *Writer) Send(resp Response) error {
	payload, err := json.Marshal(resp)
	if err != nil {
		return fmt.Errorf("marshal response: %w", err)
	}
	if len(payload) > MaxOutgoingBytes {
		return fmt.Errorf("outgoing message exceeds 1 MiB limit (%d bytes)", len(payload))
	}

	wr.mu.Lock()
	defer wr.mu.Unlock()

	var header [4]byte
	binary.NativeEndian.PutUint32(header[:], uint32(len(payload)))
	if _, err := wr.w.Write(header[:]); err != nil {
		return err
	}
	if _, err := wr.w.Write(payload); err != nil {
		return err
	}
	return nil
}
