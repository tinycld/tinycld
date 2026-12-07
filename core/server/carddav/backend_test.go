package carddav

import "testing"

func TestExtractVCardUID(t *testing.T) {
	const book = "/dav/contacts/u/ab/default/"
	cases := []struct{ path, want string }{
		{"/dav/contacts/u/ab/default/urn:uuid:abc.vcf", "urn:uuid:abc"},
		{"/dav/contacts/u/ab/default/", ""},
		{"/dav/contacts/u/ab/default/plain.vcf", "plain"},
		// Outside the book the request came in on: no UID.
		{"/contacts/u/ab/default/plain.vcf", ""},
		{"/dav/contacts/u/ab/other/plain.vcf", ""},
		{"/dav/contacts/u/ab/default/a/b.vcf", ""},
	}
	for _, tc := range cases {
		if got := extractVCardUID(book, tc.path); got != tc.want {
			t.Errorf("extractVCardUID(%q) = %q, want %q", tc.path, got, tc.want)
		}
	}
}
