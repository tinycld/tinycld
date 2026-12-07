package carddav

import "testing"

func TestSingleOrgScope_BookPath(t *testing.T) {
	s := singleOrgScope{prefix: "/dav/contacts", bookSegment: "default"}
	b := s.book()
	if b.Path != "/dav/contacts/u/ab/default/" {
		t.Errorf("book path = %q, want /dav/contacts/u/ab/default/", b.Path)
	}
	if b.Name == "" {
		t.Error("book name should be non-empty")
	}
}

func TestHandlerFor_NilWhenNoSources(t *testing.T) {
	if h := HandlerFor(nil, nil); h != nil {
		t.Error("HandlerFor with no sources should return nil")
	}
}

func TestPrefixes_NoneWithoutSources(t *testing.T) {
	if got := Prefixes(nil); len(got) != 0 {
		t.Errorf("Prefixes(nil) = %v, want none", got)
	}
	if HasPrefix(nil, "/.well-known/carddav") {
		t.Error("HasPrefix claims discovery with no sources")
	}
}
