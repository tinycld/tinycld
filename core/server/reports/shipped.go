package reports

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
	"github.com/pocketbase/dbx"
)

// maxShippedKey is the reports.shipped_key column's max (the migration).
const maxShippedKey = 120

// Shipped is a report a package ships: a published report every user sees,
// or with Unpublished a report its package shares, owned by the first admin. Register it from the package's Register(app).
type Shipped struct {
	// Key names the report for good: "<package>.<name>".
	Key         string
	Title       string
	Description string
	Spec        json.RawMessage
	// Revision is 1 or more. Raise it whenever Spec, Title or Description
	// changes: the server then replaces the stored report's spec, title and
	// description at its next start.
	Revision int
	// Unpublished ships the report unpublished: core never publishes it, and
	// the package shares it with the people who should see it.
	Unpublished bool
	// Live keeps this report live though it reads a source that is NotLive:
	// its runs carry their data topics. Set it only on a report whose run
	// stays fast on the largest data set. A copy of the report, and the
	// shipped record after someone changed its spec, are not live.
	Live bool
}

var (
	// shippedMu guards shipped only; never hold it across a Validate, which
	// reads shipped again for a drill's target (shippedParamDefs).
	shippedMu sync.Mutex
	shipped   = map[string]Shipped{}
	// reconcileMu keeps reconciles one at a time, so two of them never
	// create the same missing report.
	reconcileMu sync.Mutex
)

// RegisterShipped adds a package's shipped report. Registering a key again
// replaces it. A malformed report panics at boot: it is a wiring mistake in
// the package's code. Its spec is checked against the sources when the
// server starts (ReconcileShipped).
func RegisterShipped(s Shipped) {
	if err := validateShipped(s); err != nil {
		panic(fmt.Sprintf("reports.RegisterShipped(%q): %v", s.Key, err))
	}
	s.Spec = slices.Clone(s.Spec)
	shippedMu.Lock()
	defer shippedMu.Unlock()
	shipped[s.Key] = s
}

func validateShipped(s Shipped) error {
	switch {
	case !sourceKeyRe.MatchString(s.Key) || len(s.Key) > maxShippedKey:
		return fmt.Errorf("key must look like \"<package>.<name>\" and have at most %d characters", maxShippedKey)
	case strings.TrimSpace(s.Title) == "" || len(s.Title) > 200:
		return fmt.Errorf("a title has 1 to 200 characters")
	case len(s.Description) > 2000:
		return fmt.Errorf("a description has at most 2000 characters")
	case s.Revision < 1:
		return fmt.Errorf("revision starts at 1")
	case len(s.Spec) > maxSpecBytes || !json.Valid(s.Spec):
		return fmt.Errorf("the spec is not JSON of at most %d bytes", maxSpecBytes)
	}
	return nil
}

// shippedLive reports whether the saved report rec is a shipped report that
// is registered Live and still holds the shipped spec. Its owner or an
// editor can change the spec of a shipped record; the changed report is not
// the one the package measured, so it is not live.
func shippedLive(rec *core.Record) bool {
	shippedMu.Lock()
	s, ok := shipped[rec.GetString("shipped_key")]
	shippedMu.Unlock()
	if !ok || !s.Live {
		return false
	}
	_, stored, err := loadStored(s.Spec)
	return err == nil && sameJSON(specBytes(rec), stored)
}

func isShipped(key string) bool {
	shippedMu.Lock()
	defer shippedMu.Unlock()
	_, ok := shipped[key]
	return ok
}

// shippedParamDefs is the params of the shipped report key, read from its
// spec; false when no package ships key or its spec does not load.
func shippedParamDefs(key string) ([]ParamDef, bool) {
	shippedMu.Lock()
	s, ok := shipped[key]
	shippedMu.Unlock()
	if !ok {
		return nil, false
	}
	spec, _, err := Load(s.Spec)
	if err != nil {
		return nil, false
	}
	return spec.Params, true
}

// ReconcileShipped makes the stored reports match the shipped ones. A
// missing report is created and owned by the first admin, and published by
// them unless it is Unpublished; with no admin yet it waits until one appears (shipForAdmin). A
// stored report whose revision is older gets the shipped spec, title and
// description; its owner and whether it is published stay as people left
// them. A spec that does not validate is skipped and named in the returned
// error, so one broken report does not stop the others.
func ReconcileShipped(app core.App) error {
	reconcileMu.Lock()
	defer reconcileMu.Unlock()
	shippedMu.Lock()
	all := maps.Clone(shipped)
	shippedMu.Unlock()
	var errs []error
	var admin *core.Record
	for _, key := range slices.Sorted(maps.Keys(all)) {
		s := all[key]
		rec, err := app.FindFirstRecordByFilter(reportsCollection, "shipped_key = {:k}", dbx.Params{"k": key})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			errs = append(errs, fmt.Errorf("shipped report %q: %w", key, err))
			continue
		}
		if rec != nil && rec.GetInt("shipped_revision") >= s.Revision {
			continue
		}
		stored, source, err := shippedSpec(app, s)
		if err != nil {
			errs = append(errs, fmt.Errorf("shipped report %q: %w", key, err))
			continue
		}
		if rec == nil {
			if admin == nil {
				if admin, err = firstAdmin(app, ""); err != nil {
					return errors.Join(append(errs, err)...)
				}
				if admin == nil {
					return errors.Join(errs...)
				}
			}
			col, err := app.FindCachedCollectionByNameOrId(reportsCollection)
			if err != nil {
				return errors.Join(append(errs, err)...)
			}
			rec = core.NewRecord(col)
			rec.Set("owner", admin.Id)
			rec.Set("published", !s.Unpublished)
			if !s.Unpublished {
				rec.Set("published_by", admin.Id)
			}
			rec.Set("shipped_key", key)
		}
		rec.Set("title", s.Title)
		rec.Set("description", s.Description)
		rec.Set("spec", stored)
		rec.Set("source", source)
		rec.Set("shipped_revision", s.Revision)
		rec.Set("broken", nil)
		if err := app.Save(rec); err != nil {
			errs = append(errs, fmt.Errorf("shipped report %q: %w", key, err))
		}
	}
	return errors.Join(errs...)
}

// shippedSpec loads and validates a shipped spec on app, as a client save
// does.
func shippedSpec(app core.App, s Shipped) (types.JSONRaw, string, error) {
	spec, stored, err := loadStored(s.Spec)
	if err != nil {
		return nil, "", err
	}
	if err := Validate(app, spec); err != nil {
		return nil, "", err
	}
	return stored, spec.Source, nil
}

// shipForAdmin creates the shipped reports when a users record that is an
// active admin is saved: the setup wizard's first owner is the first
// moment a fresh install has someone to own them. Every save of an admin
// runs it; with nothing missing it reads one row per shipped report.
func shipForAdmin(e *core.RecordEvent) error {
	if isActiveAdmin(e.Record) && hasShipped() {
		if err := ReconcileShipped(e.App); err != nil {
			log.Error("shipped reports not reconciled", "err", err)
		}
	}
	return e.Next()
}

func hasShipped() bool {
	shippedMu.Lock()
	defer shippedMu.Unlock()
	return len(shipped) > 0
}

// onReportDelete refuses to delete a shipped report while its package
// ships it: the next start would make it again. An admin who owns or edits
// it can unpublish it, which hides it from all but its owner and the people
// it is shared with. Once the package is gone, the report can be deleted.
func onReportDelete(e *core.RecordRequestEvent) error {
	if e.HasSuperuserAuth() {
		return e.Next()
	}
	if key := e.Record.GetString("shipped_key"); key != "" && isShipped(key) {
		const msg = "This report ships with a package. An admin who owns or edits it can unpublish it instead."
		return e.BadRequestError(msg, fieldError("shipped_key", "shipped", msg))
	}
	return e.Next()
}

// firstAdmin is the oldest active owner, else the oldest active admin,
// leaving out the user except (when set). nil when there is none.
func firstAdmin(app core.App, except string) (*core.Record, error) {
	for _, role := range []string{"owner", "admin"} {
		recs, err := app.FindRecordsByFilter("users",
			"role = {:role} && disabled != true && id != {:except}", "created,id", 1, 0,
			dbx.Params{"role": role, "except": except})
		if err != nil {
			return nil, fmt.Errorf("find the first %s: %w", role, err)
		}
		if len(recs) == 1 {
			return recs[0], nil
		}
	}
	return nil, nil
}

// drillTargets finds the stored report of each shipped key and keeps those
// the reader may view (R8). A key with no stored report yet, or one the
// reader may not view, maps to nil; any other read error fails the run.
func drillTargets(app core.App, info *core.RequestInfo, keys []string) (map[string]*DrillTarget, error) {
	out := map[string]*DrillTarget{}
	for _, key := range keys {
		if _, seen := out[key]; seen {
			continue
		}
		out[key] = nil
		rec, err := app.FindFirstRecordByFilter(reportsCollection, "shipped_key = {:k}", dbx.Params{"k": key})
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if _, err := FindViewableRecord(app, info, reportsCollection, rec.Id); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			return nil, err
		}
		out[key] = &DrillTarget{ReportID: rec.Id, Title: rec.GetString("title")}
	}
	return out, nil
}
