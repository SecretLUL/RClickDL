package downloader

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"rcdl-host/internal/protocol"
)

func TestValidateURL(t *testing.T) {
	valid := []string{
		"https://x.com/user/status/123456",
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
		"http://example.com/video.mp4",
	}
	for _, u := range valid {
		if _, err := ValidateURL(u); err != nil {
			t.Errorf("expected valid URL %q, got err: %v", u, err)
		}
	}

	invalid := []string{
		"",
		"--exec=whoami",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"https://",
	}
	for _, u := range invalid {
		if _, err := ValidateURL(u); err == nil {
			t.Errorf("expected invalid URL %q to fail", u)
		}
	}
}

func TestIsAuthFirstPlatform(t *testing.T) {
	yes := []string{
		"https://x.com/foo/status/1",
		"https://mobile.x.com/foo/status/1",
		"https://twitter.com/foo/status/1",
		"https://www.instagram.com/reel/abc/",
		"https://www.tiktok.com/@user/video/123",
	}
	for _, u := range yes {
		if !IsAuthFirstPlatform(u) {
			t.Errorf("expected %q to be auth-first", u)
		}
	}

	no := []string{
		"https://www.youtube.com/watch?v=abc",
		"https://vimeo.com/12345",
	}
	for _, u := range no {
		if IsAuthFirstPlatform(u) {
			t.Errorf("expected %q NOT to be auth-first", u)
		}
	}
}

func TestBuildArgsCompatibleAndAudio(t *testing.T) {
	req := &protocol.Request{
		URL:          "https://www.youtube.com/watch?v=abc&list=PL123",
		Mode:         "video",
		VideoQuality: "compatible",
	}
	args := BuildArgs(req, "/tmp/job1", "/usr/bin/ffmpeg", "/tmp/c.txt", 2)

	for _, mustContain := range []string{
		"--no-simulate",
		"--no-playlist",
		"--no-mtime",
		"--windows-filenames",
		"--merge-output-format",
		"mp4",
		"vcodec:h264,res,acodec:m4a",
		"--playlist-items",
		"2",
		"--cookies",
		"/tmp/c.txt",
		"--",
		req.URL,
	} {
		if !slices.Contains(args, mustContain) {
			t.Errorf("expected args to contain %q; got %v", mustContain, args)
		}
	}

	audioReq := &protocol.Request{
		URL:            "https://www.youtube.com/watch?v=abc",
		Mode:           "audio",
		AudioFormat:    "mp3",
		EmbedThumbnail: true,
	}
	audioArgs := BuildArgs(audioReq, "/tmp/job2", "", "", 1)
	for _, mustContain := range []string{"-x", "--audio-format", "mp3", "--audio-quality", "0", "--embed-thumbnail", "--convert-thumbnails", "jpg"} {
		if !slices.Contains(audioArgs, mustContain) {
			t.Errorf("expected audio args to contain %q; got %v", mustContain, audioArgs)
		}
	}

	cappedReq := &protocol.Request{
		URL:           "https://www.youtube.com/watch?v=abc",
		Mode:          "video",
		VideoQuality:  "compatible",
		MaxResolution: "1080",
	}
	cappedArgs := BuildArgs(cappedReq, "/tmp/job3", "", "", 1)
	for _, mustContain := range []string{
		"bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b",
		"vcodec:h264,res:1080,acodec:m4a",
	} {
		if !slices.Contains(cappedArgs, mustContain) {
			t.Errorf("expected capped args to contain %q; got %v", mustContain, cappedArgs)
		}
	}
}

func TestProgressAndRetryParsing(t *testing.T) {
	prog, ok := ParseProgressLine("RCDL_PROG: 42.5%\t2.35MiB/s\t00:12")
	if !ok || prog.Percent != 42.5 || prog.Speed != "2.35MiB/s" || prog.ETA != "00:12" {
		t.Fatalf("unexpected progress parse: ok=%v ev=%+v", ok, prog)
	}

	meta, ok := ParseMetaLine("RCDL_META:Cool Video\tabc123\tYoutube\thttps://i.ytimg.com/vi/abc123/hqdefault.jpg")
	if !ok || meta.Title != "Cool Video" || meta.ID != "abc123" || meta.Platform != "Youtube" || meta.ThumbnailURL != "https://i.ytimg.com/vi/abc123/hqdefault.jpg" {
		t.Fatalf("unexpected meta parse: ok=%v ev=%+v", ok, meta)
	}
	if !isValidCompactJPEG([]byte{0xFF, 0xD8, 0xFF, 0xE0}) {
		t.Errorf("expected valid JPEG magic bytes to pass")
	}
	if isValidCompactJPEG([]byte("not-a-jpeg")) {
		t.Errorf("expected invalid JPEG bytes to fail")
	}

	finalPath, ok := ParseFinalLine(`RCDL_FINAL:C:\Users\Test\Downloads\.rcdl-tmp-1\Cool [abc].mp4`)
	if !ok || finalPath != `C:\Users\Test\Downloads\.rcdl-tmp-1\Cool [abc].mp4` {
		t.Fatalf("unexpected final parse: ok=%v path=%q", ok, finalPath)
	}

	if !ShouldRetryWithCookies("ERROR: [youtube] abc: Sign in to confirm you're not a bot.") {
		t.Errorf("expected bot-check error to trigger cookie retry")
	}
	if ShouldRetryWithCookies("ERROR: Unsupported URL: https://example.com/404") {
		t.Errorf("did not expect unsupported URL to trigger cookie retry")
	}
}

func TestMoveToTargetDirDeduplicates(t *testing.T) {
	targetDir := t.TempDir()
	tmpDir := t.TempDir()

	var out bytes.Buffer
	m := NewManager(protocol.NewWriter(&out), 1)
	defer m.Shutdown()

	src1 := filepath.Join(tmpDir, "Clip [123].mp4")
	src2 := filepath.Join(tmpDir, "Clip [123].mp4")
	if err := os.WriteFile(src1, []byte("first"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst1, err := m.moveToTargetDir(src1, targetDir)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(dst1) != "Clip [123].mp4" {
		t.Fatalf("unexpected first destination: %s", dst1)
	}

	if err := os.WriteFile(src2, []byte("second"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst2, err := m.moveToTargetDir(src2, targetDir)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(dst2) != "Clip [123] (1).mp4" {
		t.Fatalf("unexpected deduplicated destination: %s", dst2)
	}
}

func TestGifHelpers(t *testing.T) {
	if !isDirectGifURL("https://media.giphy.com/media/abc/giphy.gif?cid=123") {
		t.Errorf("expected direct .gif URL to be recognized")
	}
	if isDirectGifURL("https://x.com/user/status/123456") {
		t.Errorf("did not expect X status URL to be a direct .gif URL")
	}
	if got := sanitizeGifFilename("funny:gif?.gif"); got != "funny_gif_.gif" {
		t.Errorf("unexpected sanitized gif filename: %q", got)
	}
}
