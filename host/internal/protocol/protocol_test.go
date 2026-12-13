package protocol

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestRoundTripFrame(t *testing.T) {
	var buf bytes.Buffer
	w := NewWriter(&buf)

	if err := w.Send(Response{
		Type:        "pong",
		ReqID:       "r1",
		OK:          true,
		HostVersion: "1.0.0",
	}); err != nil {
		t.Fatalf("Send failed: %v", err)
	}

	// Verify 4-byte native-endian length header matches payload length.
	raw := buf.Bytes()
	if len(raw) < 4 {
		t.Fatalf("frame too short: %d", len(raw))
	}
	frameLen := binary.NativeEndian.Uint32(raw[:4])
	if int(frameLen) != len(raw)-4 {
		t.Fatalf("length mismatch: header=%d actual=%d", frameLen, len(raw)-4)
	}

	// Verify Reader parses a framed Request.
	var reqBuf bytes.Buffer
	payload := []byte(`{"type":"download","id":"job-1","url":"https://x.com/user/status/123","mode":"video"}`)
	var hdr [4]byte
	binary.NativeEndian.PutUint32(hdr[:], uint32(len(payload)))
	reqBuf.Write(hdr[:])
	reqBuf.Write(payload)

	rd := NewReader(&reqBuf)
	req, err := rd.ReadMessage()
	if err != nil {
		t.Fatalf("ReadMessage failed: %v", err)
	}
	if req.Type != "download" || req.ID != "job-1" || req.URL != "https://x.com/user/status/123" {
		t.Fatalf("unexpected request parsed: %+v", req)
	}
}
