// Package sendercontainment lets a package find the one account behind most
// of this deployment's recent delivery failures, and contain it, for a caller
// that must not know which package sends mail.
//
// When a deployment's sending goes wrong, the likeliest cause is one account
// (a phished password, a leaked token), not everyone. Containing that account
// stops the cause and leaves everybody else working, so a caller that judges
// the deployment's sending asks for it before it acts on the whole
// deployment. Only the package that sent the mail can attribute a failure to
// an account, and only it knows how to contain one.
//
// So this is a registry and nothing else. A package registers a Source that
// finds and contains its own concentrated sender; the caller names a window.
// Core names no package, and a package names no caller.
package sendercontainment

import (
	"fmt"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Finder reports the user that most delivery failures at or after `since`
// trace to, with their count. It returns "" when no account dominates; that
// is the common case and the safe answer.
type Finder func(app core.App, since time.Time) (userID string, failures int, err error)

// Container contains one account that a Finder named. It must be safe to
// call again for an account that is already contained.
type Container func(app core.App, userID string, failures int, since time.Time) error

// Source is what a package registers: how it finds its concentrated sender,
// and how it contains one.
type Source struct {
	Find    Finder
	Contain Container
}

// Finding is one account a registered package holds responsible.
type Finding struct {
	Slug     string
	UserID   string
	Failures int
}

type registration struct {
	slug   string
	source Source
}

// Registry holds sources. The package-level functions use one shared default
// for the whole process; a caller that must not share it (a test, or code
// composing several apps in one process) builds its own with NewRegistry.
type Registry struct {
	mu      sync.RWMutex
	sources []registration
	bySlug  map[string]bool
}

// NewRegistry returns an empty registry.
func NewRegistry() *Registry {
	return &Registry{bySlug: map[string]bool{}}
}

var defaultRegistry = NewRegistry()

// Default returns the process-wide registry the package-level functions use.
func Default() *Registry { return defaultRegistry }

// Register adds a source. Called from a package's own Register at startup.
//
// Idempotent per slug: registering twice keeps the first, so a package
// registered by two compositions is not asked twice. A source without both
// functions is ignored.
func (r *Registry) Register(slug string, s Source) {
	if slug == "" || s.Find == nil || s.Contain == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.bySlug[slug] {
		return
	}
	r.bySlug[slug] = true
	r.sources = append(r.sources, registration{slug: slug, source: s})
}

// Registered reports which packages have registered a source.
func (r *Registry) Registered() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]string, 0, len(r.sources))
	for _, reg := range r.sources {
		out = append(out, reg.slug)
	}
	return out
}

func (r *Registry) snapshot() []registration {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]registration, len(r.sources))
	copy(out, r.sources)
	return out
}

// Find asks every source for its concentrated sender over the window and
// changes nothing.
//
// A failing source contributes no finding and is reported in `partial`: "no
// account dominates" and "could not say" are different answers, and a caller
// about to act on the whole deployment must be able to tell them apart.
func (r *Registry) Find(app core.App, since time.Time) (findings []Finding, partial bool, errs []error) {
	for _, reg := range r.snapshot() {
		userID, failures, err := reg.source.Find(app, since)
		if err != nil {
			partial = true
			errs = append(errs, fmt.Errorf("%s: %w", reg.slug, err))
			continue
		}
		if userID == "" {
			continue
		}
		findings = append(findings, Finding{Slug: reg.slug, UserID: userID, Failures: failures})
	}
	return findings, partial, errs
}

// Contain finds each source's concentrated sender over the window and has
// that source contain it. It returns the accounts that were contained.
//
// A source whose Find fails contains nobody: an account is never locked out
// on a judgement that could not be made. A failed Contain is reported in
// errs and the account is not listed as contained.
func (r *Registry) Contain(app core.App, since time.Time) (contained []Finding, errs []error) {
	for _, reg := range r.snapshot() {
		userID, failures, err := reg.source.Find(app, since)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: find: %w", reg.slug, err))
			continue
		}
		if userID == "" {
			continue
		}
		if err := reg.source.Contain(app, userID, failures, since); err != nil {
			errs = append(errs, fmt.Errorf("%s: contain %s: %w", reg.slug, userID, err))
			continue
		}
		contained = append(contained, Finding{Slug: reg.slug, UserID: userID, Failures: failures})
	}
	return contained, errs
}

// Register adds a source to the default registry.
func Register(slug string, s Source) { defaultRegistry.Register(slug, s) }

// Registered reports which packages registered on the default registry.
func Registered() []string { return defaultRegistry.Registered() }

// Find asks every source on the default registry; see Registry.Find.
func Find(app core.App, since time.Time) (findings []Finding, partial bool, errs []error) {
	return defaultRegistry.Find(app, since)
}

// Contain finds and contains through the default registry; see
// Registry.Contain.
func Contain(app core.App, since time.Time) (contained []Finding, errs []error) {
	return defaultRegistry.Contain(app, since)
}

// ResetForTesting clears the default registry. A test that registers a source
// on it must call it (t.Cleanup) so the registration does not leak into the
// next test.
func ResetForTesting() {
	defaultRegistry.mu.Lock()
	defaultRegistry.sources, defaultRegistry.bySlug = nil, map[string]bool{}
	defaultRegistry.mu.Unlock()
}
