// Package fts is core's shared full-text-search capability. It owns the raw
// SQLite FTS5 index sync + query for any feature collection, driven by a
// per-package Config. A package passes its Config to RegisterSync from its own
// Go Register.
//
// Keeping the raw SQL here means it never crosses the untrusted package-TS
// boundary: a package hands over a Config and core binds the index-sync record
// hooks. The `$fts` JS binding (bindings.go) exists for the rare package that
// must query imperatively from TS, but the data-plane path is pure core Go.
//
// The FTS virtual table itself is created by the package's JS pb-migrations
// (the schema source of truth); this package only reads and writes it.
package fts

import (
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Config describes one feature collection's FTS index. One Config drives both
// the index-sync hooks (Table + Columns) and the search route (Scope +
// Output).
type Config struct {
	// Slug is the owning package slug (e.g. "contacts") — used for the
	// generated search route path /api/{slug}/search and for log context.
	Slug string

	// Collection is the PocketBase collection whose records are indexed
	// (e.g. "contacts").
	Collection string

	// Table is the FTS5 virtual table name (e.g. "fts_contacts"), created by
	// the package's JS migration.
	Table string

	// Columns maps each FTS5 column to the source record field. Order is not
	// significant. The FTS row's `record_id` is always the record Id and is
	// not listed here. A column whose Strip is true has HTML tags removed
	// before indexing (editor fields).
	Columns []Column

	// Scope constrains results to rows the caller may see.
	Scope Scope

	// ExcludeField, when set, drops rows whose BOOL field is true (e.g.
	// boards' `archived`).
	//
	// Deliberately distinct from SoftDeleteField: that one splits on
	// `field = ''` vs `!= ''`, which is correct for a TEXT timestamp but
	// misbehaves against a bool column under SQLite's loose typing. Two
	// mechanisms, two column types — do not conflate them.
	ExcludeField string

	// Output lists the collection columns the search route returns per hit,
	// in addition to the record id. These are read straight from the joined
	// collection row (never from the FTS table), so they are safe raw values.
	Output []OutputColumn

	// SoftDeleteField, when set, is the collection field the search route uses
	// to split live vs. deleted results (empty string = live). Mirrors each
	// feature's soft-delete convention. Empty disables the split.
	SoftDeleteField string
}

// OutputColumn is one column the search route returns, with the JSON type it
// should be coerced to so the response shape matches the collection schema (e.g.
// a `favorite` bool must not come back as the string "0", which is truthy in JS).
type OutputColumn struct {
	// Name is the collection column (and the JSON key).
	Name string
	// Type coerces the raw string value: "" or "string" (default), "bool", "number".
	Type string
}

// Column binds an FTS5 column to a record field.
type Column struct {
	// FTS is the FTS5 column name (must match the CREATE VIRTUAL TABLE).
	FTS string
	// Field is the source record field name.
	Field string
	// Strip removes HTML tags before indexing (for editor/rich-text fields).
	Strip bool
	// Text, when set, computes the indexed text from the whole record instead
	// of reading Field (a JSON column whose searchable parts depend on other
	// rows, say). Strip still applies to its result.
	Text func(record *core.Record) string
}

// Scope constrains search results to rows the requesting user may see. It is an
// interface because ownership is not uniform: some collections hold the owner's
// id directly, others grant access through a membership table.
type Scope interface {
	// clause returns a SQL fragment ANDed into the WHERE. Identifiers come
	// from config (trusted); the user id is always a bound parameter.
	clause() string
	params(userID string) map[string]any
}

// OwnerScope resolves ownership through a single relation field holding the
// user's id directly (single-org: the former user_org junction is gone).
type OwnerScope struct {
	// Field is the collection field holding the owner reference.
	Field string
}

func (s OwnerScope) clause() string {
	return "c." + s.Field + " IN ({:scopeUser})"
}

func (s OwnerScope) params(userID string) map[string]any {
	return map[string]any{"scopeUser": userID}
}

// MemberScope resolves access through a membership table: the record is visible
// when the user holds a row granting them its parent. Emitted as a live
// subquery rather than a cached grant, so removing a member takes effect on the
// next search.
type MemberScope struct {
	// Table is the membership collection (e.g. "boards_project_members").
	Table string
	// MemberField is the column in Table pointing at the parent record.
	MemberField string
	// UserField is the column in Table pointing at the user.
	UserField string
	// RecordField is the column on the SEARCHED collection pointing at the
	// same parent.
	RecordField string
	// Private, when set, narrows the scope for rows marked private. Optional.
	Private *PrivateRows
	// Invited, when set, also admits rows the user is invited to by address.
	// Optional.
	Invited *InvitedRows
}

// PrivateRows hides rows marked private from members who may not read them.
//
// Search matches on a row's text, so a hit alone tells the caller what a row
// says, even when the row is shown with its details masked. A private row is
// therefore a hit only for the user OwnerField names and for members whose
// role (RoleField in the membership Table) is one of Roles.
type PrivateRows struct {
	// Field is the column on the searched collection that marks a row private
	// (e.g. "visibility").
	Field string
	// Value is the Field value that means private (e.g. "private").
	Value string
	// OwnerField is the column on the searched collection naming the user who
	// may always see the row. Optional.
	OwnerField string
	// RoleField is the role column in the membership Table.
	RoleField string
	// Roles are the member roles that may see a private row.
	Roles []string
}

// InvitedRows admits rows a user is invited to by address, without a
// membership: a row is a hit when Table holds a (RecordField = row id,
// EmailField = the user's address) pair. An invited user also sees a private
// row: the invitation is the grant.
//
// EmailField must hold the address trimmed and lower-cased in ASCII only, the
// way SQLite's LOWER lowers the user's address for the comparison.
type InvitedRows struct {
	// Table holds one row per (record, invited address).
	Table string
	// RecordField is the column in Table pointing at the searched row.
	RecordField string
	// EmailField is the column in Table holding the lower-case address.
	EmailField string
}

func (s MemberScope) clause() string {
	member := s.memberClause()
	if s.Invited == nil {
		return member
	}
	// Identifiers come from config (trusted); the user is bound.
	invited := "c.id IN (SELECT " + s.Invited.RecordField + " FROM " + s.Invited.Table +
		" WHERE " + s.Invited.EmailField + " != '' AND " + s.Invited.EmailField +
		" = (SELECT LOWER(TRIM(email)) FROM users WHERE id = {:scopeUser}))"
	return "((" + member + ") OR " + invited + ")"
}

func (s MemberScope) memberClause() string {
	member := "c." + s.RecordField + " IN (SELECT " + s.MemberField +
		" FROM " + s.Table + " WHERE " + s.UserField + " = {:scopeUser}"
	out := member + ")"
	if s.Private == nil {
		return out
	}

	// Identifiers come from config (trusted); the marker value and the roles
	// are bound.
	allowed := []string{"c." + s.Private.Field + " != {:scopePrivate}"}
	if s.Private.OwnerField != "" {
		allowed = append(allowed, "c."+s.Private.OwnerField+" = {:scopeUser}")
	}
	if len(s.Private.Roles) > 0 {
		placeholders := make([]string, len(s.Private.Roles))
		for i := range s.Private.Roles {
			placeholders[i] = "{:scopeRole" + strconv.Itoa(i) + "}"
		}
		allowed = append(allowed, member+" AND "+s.Private.RoleField+
			" IN ("+strings.Join(placeholders, ", ")+"))")
	}
	return out + " AND (" + strings.Join(allowed, " OR ") + ")"
}

func (s MemberScope) params(userID string) map[string]any {
	out := map[string]any{"scopeUser": userID}
	if s.Private != nil {
		out["scopePrivate"] = s.Private.Value
		for i, role := range s.Private.Roles {
			out["scopeRole"+strconv.Itoa(i)] = role
		}
	}
	return out
}
