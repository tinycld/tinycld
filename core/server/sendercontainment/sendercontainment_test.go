package sendercontainment

import (
	"errors"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Core must not know a real package. A test that reaches for a real slug is
// how that rule quietly stops holding.
const fakeSlug = "widgets"

// fakeSource finds `user` (or nobody when it is "") and records each
// containment it is asked for.
type fakeSource struct {
	user      string
	failures  int
	findErr   error
	contErr   error
	contained []string
	since     time.Time
}

func (f *fakeSource) source() Source {
	return Source{
		Find: func(_ core.App, since time.Time) (string, int, error) {
			f.since = since
			return f.user, f.failures, f.findErr
		},
		Contain: func(_ core.App, userID string, _ int, _ time.Time) error {
			if f.contErr != nil {
				return f.contErr
			}
			f.contained = append(f.contained, userID)
			return nil
		},
	}
}

func TestFind_ReportsWithoutContaining(t *testing.T) {
	r := NewRegistry()
	src := &fakeSource{user: "u1", failures: 9}
	r.Register(fakeSlug, src.source())
	since := time.Now().Add(-24 * time.Hour)

	findings, partial, errs := r.Find(nil, since)
	if partial || len(errs) != 0 {
		t.Fatalf("partial = %v, errs = %v", partial, errs)
	}
	want := Finding{Slug: fakeSlug, UserID: "u1", Failures: 9}
	if len(findings) != 1 || findings[0] != want {
		t.Fatalf("findings = %v, want [%v]", findings, want)
	}
	if !src.since.Equal(since) {
		t.Errorf("the source got window %v, want %v", src.since, since)
	}
	if len(src.contained) != 0 {
		t.Errorf("Find contained %v; it must change nothing", src.contained)
	}
}

func TestContain_ContainsEachFinding(t *testing.T) {
	r := NewRegistry()
	found := &fakeSource{user: "u1", failures: 9}
	quiet := &fakeSource{}
	r.Register(fakeSlug, found.source())
	r.Register("gadgets", quiet.source())

	contained, errs := r.Contain(nil, time.Now())
	if len(errs) != 0 {
		t.Fatalf("errs = %v", errs)
	}
	if len(contained) != 1 || contained[0].UserID != "u1" {
		t.Fatalf("contained = %v, want u1", contained)
	}
	if len(found.contained) != 1 || found.contained[0] != "u1" {
		t.Errorf("the finding source contained %v, want [u1]", found.contained)
	}
	if len(quiet.contained) != 0 {
		t.Errorf("a source with no finding contained %v", quiet.contained)
	}
}

// "No account dominates" and "could not say" are different answers; nobody is
// locked out on a judgement that could not be made.
func TestFailedFindIsPartialAndContainsNobody(t *testing.T) {
	r := NewRegistry()
	src := &fakeSource{user: "u1", failures: 9, findErr: errors.New("cannot count")}
	r.Register(fakeSlug, src.source())

	findings, partial, errs := r.Find(nil, time.Now())
	if !partial || len(errs) != 1 || len(findings) != 0 {
		t.Errorf("Find = (%v, %v, %v), want no finding, partial, one error", findings, partial, errs)
	}

	contained, errs := r.Contain(nil, time.Now())
	if len(contained) != 0 || len(errs) != 1 {
		t.Errorf("Contain = (%v, %v), want nobody contained and one error", contained, errs)
	}
	if len(src.contained) != 0 {
		t.Errorf("contained %v after a failed find", src.contained)
	}
}

func TestFailedContainIsNotReportedAsContained(t *testing.T) {
	r := NewRegistry()
	src := &fakeSource{user: "u1", failures: 9, contErr: errors.New("cannot save")}
	r.Register(fakeSlug, src.source())

	contained, errs := r.Contain(nil, time.Now())
	if len(contained) != 0 || len(errs) != 1 {
		t.Errorf("Contain = (%v, %v), want nobody contained and one error", contained, errs)
	}
}

func TestRegister_IsIdempotentPerSlugAndIgnoresIncomplete(t *testing.T) {
	r := NewRegistry()
	first := &fakeSource{user: "first"}
	second := &fakeSource{user: "second"}
	r.Register(fakeSlug, first.source())
	r.Register(fakeSlug, second.source())
	r.Register("", first.source())
	r.Register("gadgets", Source{Find: first.source().Find})

	if got := r.Registered(); len(got) != 1 || got[0] != fakeSlug {
		t.Fatalf("Registered() = %v, want [%s]", got, fakeSlug)
	}
	findings, _, _ := r.Find(nil, time.Now())
	if len(findings) != 1 || findings[0].UserID != "first" {
		t.Errorf("findings = %v, want the first registration only", findings)
	}
}

func TestPackageFunctionsUseTheDefaultRegistry(t *testing.T) {
	t.Cleanup(ResetForTesting)
	ResetForTesting()

	src := &fakeSource{user: "u1", failures: 5}
	Register(fakeSlug, src.source())

	if got := Default().Registered(); len(got) != 1 || got[0] != fakeSlug {
		t.Errorf("Default().Registered() = %v, want [%s]", got, fakeSlug)
	}
	if findings, _, _ := Find(nil, time.Now()); len(findings) != 1 {
		t.Errorf("Find = %v, want one finding", findings)
	}
	if contained, _ := Contain(nil, time.Now()); len(contained) != 1 {
		t.Errorf("Contain = %v, want one account", contained)
	}

	ResetForTesting()
	if got := Registered(); len(got) != 0 {
		t.Errorf("Registered() after reset = %v, want nothing", got)
	}
}
