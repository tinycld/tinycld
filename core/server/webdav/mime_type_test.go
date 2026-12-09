package webdav

import "testing"

// Text and the previewers gate on the stored mime type, so a .docx stored as
// application/octet-stream cannot be opened. The runtime image ships no
// /etc/mime.types, so the guess rests on Go's built-in table alone, which has
// these types from Go 1.26 on. This test fails if a toolchain or image change
// takes them away.
func TestGuessMimeType_OfficeAndRTF(t *testing.T) {
	cases := map[string]string{
		"Report.docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		"budget.xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		"deck.pptx":   "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		"letter.rtf":  "application/rtf",
		"blob.zzz":    "application/octet-stream",
	}
	for name, want := range cases {
		if got := guessMimeType(name); got != want {
			t.Errorf("guessMimeType(%q) = %q, want %q", name, got, want)
		}
	}
}
