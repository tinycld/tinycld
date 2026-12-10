package webdav

import (
	"mime"
	"testing"
)

// Text and the previewers gate on the stored mime type, so a .docx stored as
// application/octet-stream cannot be opened. The runtime image ships no
// /etc/mime.types, and a system file on the machine that runs the test can
// hide a type that Go's own table lost. So the gated types come from the
// package's own table, and this test reads that table directly.
func TestGatedMimeTypes(t *testing.T) {
	cases := map[string]string{
		".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		".rtf":  "application/rtf",
	}
	for ext, want := range cases {
		if got := gatedMimeTypes[ext]; got != want {
			t.Errorf("gatedMimeTypes[%q] = %q, want %q", ext, got, want)
		}
	}
}

func TestGuessMimeType(t *testing.T) {
	// A type that the machine registers for a gated extension must not win.
	if err := mime.AddExtensionType(".docx", "application/x-from-the-machine"); err != nil {
		t.Fatal(err)
	}
	cases := map[string]string{
		"Report.docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		"BUDGET.XLSX": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		"deck.pptx":   "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		"letter.rtf":  "application/rtf",
		"blob.zzz":    "application/octet-stream",
		"no-ext":      "application/octet-stream",
	}
	for name, want := range cases {
		if got := guessMimeType(name); got != want {
			t.Errorf("guessMimeType(%q) = %q, want %q", name, got, want)
		}
	}
}
