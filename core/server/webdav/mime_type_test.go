package webdav

import "testing"

// Text and the previewers gate on the stored mime type, so a .docx stored as
// application/octet-stream cannot be opened. The runtime image ships no
// /etc/mime.types, so there the guess rests on Go's built-in table alone,
// which has these types from Go 1.26 on. This test guards only the guess on
// the machine that runs it (CI or a dev machine), not the runtime image. On
// unix Go also reads system files such as /etc/mime.types, so on such a
// machine those files can hide a type that Go's own table lost.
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
