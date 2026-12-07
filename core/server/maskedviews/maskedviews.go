// Package maskedviews refuses a view collection that reads a masked column.
//
// A field mask (core.SetFieldMask) makes a column read as a masked value in a
// reader's filters and sorts, beside a hook that masks the record sent to
// them. A view collection is a table of its own: its rows are read from the
// stored columns, its filters see its own columns, and the source
// collection's enrich hooks do not run for it. A view that selects a masked
// column would therefore serve the hidden value. Such a view is refused:
//
//   - when it is saved (a migration, the dashboard, Go): the save fails;
//   - at the start of serving, and again after collection changes, for a
//     view saved before the mask was registered (an upgrade that adds a mask
//     over a column an existing view reads): the view is logged as an error,
//     its records API answers 503, and its rows reach a reader with no
//     columns (an expand from a view that relates to it, a realtime event),
//     until the view is fixed. Every other collection is served.
//
// The check is lexical and conservative, because SQL can read a column
// without naming it in the select list (an expression, a subquery, a CTE
// with a column list over `*`). A view that names a collection with a masked
// column is refused when it names that column anywhere, or uses `*` other
// than in count(*). A view that needs such a collection's other columns names
// them one by one.
package maskedviews

import (
	"fmt"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/logging"
)

// Register binds the check to collection saves and to the start of serving.
func Register(app core.App) {
	app.OnCollectionValidate().BindFunc(func(e *core.CollectionEvent) error {
		if e.Collection.IsView() {
			collections, err := listCollections(e.App)
			if err != nil {
				return fmt.Errorf("view %q: the collections could not be read: %w", e.Collection.Name, err)
			}
			if problems := viewProblems(e.App, e.Collection.ViewQuery, collections); len(problems) > 0 {
				return fmt.Errorf("view %q: %s", e.Collection.Name, strings.Join(problems, "; "))
			}
		}
		return e.Next()
	})
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		// Eager at the start of serving, so a refused view is logged then and
		// not at its first read.
		s := stateOf(e.App)
		s.markStale()
		s.refused(e.App, "")
		return e.Next()
	})
	// A view saved, fixed or deleted, or a collection whose columns a view
	// reads changing, can change which views are refused. The change only
	// marks the refusals stale; the next read works them out again. A burst
	// of changes (boot migrations, a package install saving many
	// collections) therefore costs one pass, not one pass per collection.
	refresh := func(e *core.CollectionEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		stateOf(e.App).markStale()
		return nil
	}
	app.OnCollectionAfterCreateSuccess().BindFunc(refresh)
	app.OnCollectionAfterUpdateSuccess().BindFunc(refresh)
	app.OnCollectionAfterDeleteSuccess().BindFunc(refresh)
	// A refused view's rows reach a reader in other ways than its records API:
	// expanded from a view that relates to it, or in a realtime event. Every
	// one of them is enriched, so each sends no column of a refused view.
	app.OnRecordEnrich().BindFunc(func(e *core.RecordEnrichEvent) error {
		if refused(e.App, e.Record.Collection().Name) {
			for _, f := range e.Record.Collection().Fields {
				if f.GetName() != core.FieldNameId {
					e.Record.Hide(f.GetName())
				}
			}
		}
		return e.Next()
	})
	app.OnRecordsListRequest().BindFunc(func(e *core.RecordsListRequestEvent) error {
		if refused(e.App, e.Collection.Name) {
			return e.Error(http.StatusServiceUnavailable, unavailableMessage, nil)
		}
		return e.Next()
	})
	app.OnRecordViewRequest().BindFunc(func(e *core.RecordRequestEvent) error {
		if refused(e.App, e.Collection.Name) {
			return e.Error(http.StatusServiceUnavailable, unavailableMessage, nil)
		}
		return e.Next()
	})
}

const unavailableMessage = "This view is unavailable: it reads a column that has a field mask, so it would serve the hidden value. Name only the columns it needs."

// stateKey is the app store key of the app's refusal state.
const stateKey = "tinycld.maskedviews.state"

var log = logging.ForPackage("maskedviews")

// listCollections reads every collection. A variable so a test can count the
// reads a pass makes.
var listCollections = func(app core.App) ([]*core.Collection, error) {
	return app.FindAllCollections()
}

// state is one app's set of refused views, worked out lazily.
type state struct {
	mu    sync.Mutex
	stale bool
	set   map[string]bool
}

func stateOf(app core.App) *state {
	s, _ := app.Store().GetOrSet(stateKey, func() any { return &state{stale: true} }).(*state)
	return s
}

func (s *state) markStale() {
	s.mu.Lock()
	s.stale = true
	s.mu.Unlock()
}

// refused reports whether collection is a refused view, first working the
// refusals out again if a collection changed since the last pass.
func (s *state) refused(app core.App, collection string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stale {
		if set, ok := refuseUnsafeViews(app, s.set); ok {
			s.set = set
			s.stale = false
		}
	}
	return s.set[collection]
}

func refused(app core.App, collection string) bool {
	return stateOf(app).refused(app, collection)
}

// refuseUnsafeViews finds each view that reads a masked column and returns
// the set of them, logging an error for a view not in before. Serving goes
// on: one bad view must not take the whole server down. It reads the
// collection list once. ok is false when the list could not be read; the
// caller keeps its previous set and tries again at the next read.
//
// A mask registered with core.SetFieldMask after serving started is seen at
// the next collection change or restart; packages register their masks at
// boot.
func refuseUnsafeViews(app core.App, before map[string]bool) (map[string]bool, bool) {
	collections, err := listCollections(app)
	if err != nil {
		log.Error("could not list the views to check them for masked columns", "err", err)
		return nil, false
	}
	set := map[string]bool{}
	for _, v := range collections {
		if !v.IsView() {
			continue
		}
		problems := viewProblems(app, v.ViewQuery, collections)
		if len(problems) == 0 {
			continue
		}
		set[v.Name] = true
		if !before[v.Name] {
			log.Error("view refused: it reads a masked column; its records API answers 503 until the view names only the columns it needs",
				"view", v.Name, "problems", strings.Join(problems, "; "))
		}
	}
	return set, true
}

var (
	wordRegex = regexp.MustCompile(`[A-Za-z_][A-Za-z0-9_]*`)
	countStar = regexp.MustCompile(`(?i)\bcount\s*\(\s*\*\s*\)`)
)

// viewProblems lists the masked columns a view query may read, given every
// collection.
func viewProblems(app core.App, query string, collections []*core.Collection) []string {
	words := map[string]bool{}
	for _, w := range wordRegex.FindAllString(query, -1) {
		words[strings.ToLower(w)] = true
	}
	hasStar := strings.Contains(countStar.ReplaceAllString(query, ""), "*")

	var problems []string
	for _, c := range collections {
		masks := core.FieldMasksOf(app, c.Name)
		if len(masks) == 0 || !words[strings.ToLower(c.Name)] {
			continue
		}
		for _, field := range slices.Sorted(maps.Keys(masks)) {
			switch {
			case words[strings.ToLower(field)]:
				problems = append(problems, fmt.Sprintf("it reads %q.%q, which has a field mask: the view would serve its hidden value", c.Name, field))
			case hasStar:
				problems = append(problems, fmt.Sprintf("it uses * over %q, whose column %q has a field mask: name the columns it needs", c.Name, field))
			}
		}
	}
	return problems
}
