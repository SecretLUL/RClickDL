package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"

	"rcdl-host/internal/downloader"
	"rcdl-host/internal/platform"
	"rcdl-host/internal/protocol"
)

const HostVersion = "1.0.0"

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--version", "-v":
			fmt.Printf("rcdl-host %s (%s/%s)\n", HostVersion, runtime.GOOS, runtime.GOARCH)
			return
		case "--check":
			printDiagnostics()
			return
		}
	}

	reader := protocol.NewReader(os.Stdin)
	writer := protocol.NewWriter(os.Stdout)
	manager := downloader.NewManager(writer, 3)
	defer manager.Shutdown()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		manager.Shutdown()
		os.Exit(0)
	}()

	for {
		req, err := reader.ReadMessage()
		if err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return
			}
			fmt.Fprintf(os.Stderr, "[rcdl-host] read error: %v\n", err)
			return
		}

		handleRequest(req, writer, manager)
	}
}

func handleRequest(req *protocol.Request, writer *protocol.Writer, manager *downloader.Manager) {
	switch req.Type {
	case "ping":
		ytdlp := platform.ProbeTool(req.YtdlpPath, "yt-dlp", []string{"--version"}, platform.ExtraBinaryCandidates("yt-dlp"))
		ffmpeg := platform.ProbeTool(req.FfmpegPath, "ffmpeg", []string{"-version"}, platform.ExtraBinaryCandidates("ffmpeg"))
		jsrt := platform.ProbeJSRuntime()

		_ = writer.Send(protocol.Response{
			Type:         "pong",
			ReqID:        req.ReqID,
			OK:           true,
			HostVersion:  HostVersion,
			OS:           runtime.GOOS,
			Arch:         runtime.GOARCH,
			DownloadsDir: platform.DefaultDownloadsDir(),
			Ytdlp:        ytdlp,
			Ffmpeg:       ffmpeg,
			JSRuntime:    jsrt,
		})

	case "download":
		manager.Start(req)

	case "cancel":
		ok := manager.Cancel(req.ID)
		_ = writer.Send(protocol.Response{
			Type:  "action_result",
			ReqID: req.ReqID,
			ID:    req.ID,
			OK:    ok,
		})

	case "reveal":
		var err error
		if strings.TrimSpace(req.Path) == "" {
			err = platform.OpenFolder(platform.DefaultDownloadsDir())
		} else {
			err = platform.RevealFile(platform.ExpandPath(req.Path))
		}
		resp := protocol.Response{
			Type:  "action_result",
			ReqID: req.ReqID,
			OK:    err == nil,
		}
		if err != nil {
			resp.Error = err.Error()
		}
		_ = writer.Send(resp)

	case "open_folder":
		target := strings.TrimSpace(req.Path)
		if target == "" {
			target = platform.DefaultDownloadsDir()
		} else {
			target = platform.ExpandPath(target)
		}
		err := platform.OpenFolder(target)
		resp := protocol.Response{
			Type:  "action_result",
			ReqID: req.ReqID,
			OK:    err == nil,
		}
		if err != nil {
			resp.Error = err.Error()
		}
		_ = writer.Send(resp)

	default:
		_ = writer.Send(protocol.Response{
			Type:  "action_result",
			ReqID: req.ReqID,
			OK:    false,
			Error: fmt.Sprintf("unknown message type: %q", req.Type),
		})
	}
}

func printDiagnostics() {
	ytdlp := platform.ProbeTool("", "yt-dlp", []string{"--version"}, platform.ExtraBinaryCandidates("yt-dlp"))
	ffmpeg := platform.ProbeTool("", "ffmpeg", []string{"-version"}, platform.ExtraBinaryCandidates("ffmpeg"))
	jsrt := platform.ProbeJSRuntime()

	fmt.Printf("RClickDL Native Host v%s (%s/%s)\n", HostVersion, runtime.GOOS, runtime.GOARCH)
	fmt.Printf("Downloads folder : %s\n", platform.DefaultDownloadsDir())
	if ytdlp.Found {
		fmt.Printf("yt-dlp           : OK (%s) [%s]\n", ytdlp.Version, ytdlp.Path)
	} else {
		fmt.Printf("yt-dlp           : MISSING\n")
	}
	if ffmpeg.Found {
		fmt.Printf("ffmpeg           : OK (%s) [%s]\n", ffmpeg.Version, ffmpeg.Path)
	} else {
		fmt.Printf("ffmpeg           : MISSING\n")
	}
	if jsrt.Found {
		fmt.Printf("JS runtime       : OK (%s %s) [%s]\n", jsrt.Name, jsrt.Version, jsrt.Path)
	} else {
		fmt.Printf("JS runtime       : not found (optional; recommended for YouTube)\n")
	}
}
