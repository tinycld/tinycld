package reports

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// A field mask (core.SetFieldMask) makes a column read as a masked value in a
// reader's filters and sorts, beside a hook that masks the record sent to
// them. The engine reads stored columns, joins on them and runs no enrich
// hook, so a source that reads a masked column (as a field, or as the
// relation a link follows) would show or reveal the hidden value. Such a
// source is refused. Masks are registered per app, so the check runs in
// CheckSources, not in RegisterSource.

// checkMasked runs under mu (read) and reads no database.
func checkMasked(app core.App, src *Source) []string {
	var problems []string
	for _, f := range src.Fields {
		owners := linkOwners(src, f.Key)
		if len(src.Parts) == 0 {
			owners = []ownedColumn{{src.Collection, f.Column}}
		}
		if msg := maskedColumns(app, owners); msg != "" {
			problems = append(problems, fmt.Sprintf("field %q: %s", f.Key, msg))
		}
	}
	for _, l := range src.Links {
		owners := linkOwners(src, l.Field)
		if l.Cardinality == ToMany {
			owners = nil
			if target := sources[l.Target]; target != nil {
				owners = linkOwners(target, l.BackField)
			}
		}
		if msg := maskedColumns(app, owners); msg != "" {
			problems = append(problems, fmt.Sprintf("link %q: %s", l.Key, msg))
		}
	}
	return problems
}

// maskedColumns names the first of owners that has a field mask, or "".
func maskedColumns(app core.App, owners []ownedColumn) string {
	for _, o := range owners {
		if _, masked := core.FieldMasksOf(app, o.collection)[o.column]; masked {
			return fmt.Sprintf("column %q of %q has a field mask; a report would show its hidden value", o.column, o.collection)
		}
	}
	return ""
}
