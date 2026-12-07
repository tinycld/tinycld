// Package webdav is core's shared WebDAV server. It serves the WebDAV/RFC-4918
// protocol (PROPFIND/PUT/MKCOL/MOVE/DELETE, locking, Basic-Auth) over any
// feature collection shaped as a file tree, driven by per-package config (a
// Source, materialized from each package's manifest `webdav` block).
//
// Why it lives in core, not per-feature: a protocol server has to be reachable
// on a port, and on a managed deployment a reverse proxy owns every listening
// socket — an org's process serves on a unix socket handed down to it.
// Anything that must be *bound* therefore belongs to core, where the composing
// server can open it. The rule is about ports, not about Go:
// performance-sensitive work belongs in Go, and this package is Go.
//
// Separately, an org's own process links no feature package today, so the
// Source cannot be a Go literal the feature registers — it arrives as data the
// composing server materialized from the manifest. Core imports no feature
// package.
//
// What a package contributes:
//
//   - Data (this Source): which collection backs the tree and which of its
//     fields carry name/parent/size/…. This covers the whole protocol surface.
//   - Go callbacks (Hooks): the little that is neither config nor an
//     enforcement boundary — currently just the version snapshot on overwrite.
//     Authorization comes from the collection's PB rules and quota from
//     core/quota, both of which an org's own process gets too.
//   - Opt-in TS hook points, for behaviour an org wants to customize without
//     writing Go. See hooks.go; the fast path never touches a JS VM.
//
// Where it runs: in the standalone app, in-process. Under per-org process
// isolation, inside each org's own process — the composing server materializes
// the Sources and reverse-proxies to that process.
package webdav

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Source describes one feature collection served as a WebDAV file tree.
//
// The field names are data because the protocol only ever needs to read a
// name, a size, a parent pointer and a blob — nothing about what the feature
// means by them. The feature-specific questions — may this user read this row,
// does this write fit the quota — are answered by the collection's own access
// rules and by core/quota, not here.
type Source struct {
	// Slug is the owning package slug (e.g. "drive"), for log context.
	Slug string

	// Prefix is the URL path the tree is mounted at, without a trailing
	// slash (e.g. "/dav/files"). Mount it under the reserved /dav namespace:
	// the prefix is a literal server route, so a bare package slug would
	// shadow the in-app route of the same name.
	Prefix string

	// Aliases are earlier prefixes the same tree still answers at, so a
	// client set up before the tree moved keeps working. Each alias serves
	// the full protocol with hrefs under the alias itself, so a client never
	// meets a path it did not ask for. Discovery (/.well-known/webdav) points
	// at Prefix only. Optional.
	Aliases []string

	// Collection is the PocketBase collection backing the tree
	// (e.g. "drive_items").
	Collection string

	// Fields maps the tree's structural roles onto collection fields.
	Fields FieldMap

	// Trash binds the feature's soft-delete state, when it has one. Set, a
	// DAV DELETE stamps the per-user trash row (restorable from the feature's
	// own trash UI) instead of destroying the record; nil keeps hard delete.
	// Config rather than a hook because an org's Source arrives as data.
	Trash *TrashConfig

	// Hooks are the optional feature side effects. A nil hook means "no extra
	// work"; it can no longer mean "no restriction", since nothing that
	// restricts lives here any more.
	Hooks Hooks
}

// mounts returns the source at its Prefix, then one copy per alias with that
// alias as its Prefix.
func (s Source) mounts() []Source {
	out := make([]Source, 0, 1+len(s.Aliases))
	primary := s
	primary.Aliases = nil
	out = append(out, primary)
	for _, alias := range s.Aliases {
		mount := primary
		mount.Prefix = alias
		out = append(out, mount)
	}
	return out
}

// TrashConfig names the per-user soft-delete state collection — drive's
// `drive_item_state` — and its fields. One row per (item, user): a non-empty
// trash stamp hides the entry from THAT user's DAV view; other users (and the
// feature's trash screen, which restores by clearing the stamp) still see it.
type TrashConfig struct {
	// Collection is the state collection (e.g. "drive_item_state").
	Collection string

	// ItemField is the relation to the tree collection (e.g. "item").
	ItemField string

	// UserField is the relation to users (e.g. "user").
	UserField string

	// TrashedAtField is the text/date field stamped on trash; empty value =
	// not trashed (e.g. "trashed_at").
	TrashedAtField string
}

// FieldMap binds tree semantics to collection field names.
type FieldMap struct {
	// Name is the field holding the entry's basename (e.g. "name").
	Name string

	// Parent is the self-relation to the containing folder; empty string
	// value means a root-level entry (e.g. "parent").
	Parent string

	// IsFolder is the bool field marking directories (e.g. "is_folder").
	IsFolder string

	// Size is the number field holding the blob size in bytes (e.g. "size").
	Size string

	// MimeType is the text field holding the content type (e.g. "mime_type").
	// Optional: when empty, no MIME is stamped on create.
	MimeType string

	// File is the file field holding the blob (e.g. "file").
	File string

	// Owner is the relation to the users row that created the entry
	// (e.g. "created_by"). Stamped on every create.
	Owner string

	// Updated is the autodate field surfaced as the entry's mtime
	// (e.g. "updated"). Optional: when empty, mtime is the zero time.
	Updated string
}

// Hooks are the per-feature side effects the protocol defers to the package.
//
// Authorization is deliberately NOT here. WebDAV evaluates the collection's own
// PocketBase access rules (List/View/Update/Delete) via app.CanAccessRecord, so
// there is exactly one place a tree's permissions are defined — the migration —
// and the DAV path cannot drift from what the REST API and the web UI enforce.
//
// It also has to be that way for a managed deployment. A rule is a string and
// travels in the schema; a Go closure cannot cross a process boundary. Were
// authorization a hook, an org's own process (which links no feature package)
// would serve the tree with no per-record checks at all.
//
// What remains here is the work that genuinely is not an access decision.
//
// Storage quota is NOT here either, and for the same reason: it is an
// enforcement boundary, so it lives in core/quota as a record hook that every
// write path — including this one, whose writes go through app.Save — passes
// through by construction.
//
// Hooks travel on the Source itself: under the single-Register contract each
// feature mounts its own sources (standalone and per-org process alike), so its
// closures ride along directly — the old materialized-config mount that could
// not carry Go closures (and needed a by-slug registry to close the gap, R7) is
// retired.
type Hooks struct {
	// BeforeOverwrite runs just before an existing entry's blob is replaced —
	// drive uses it to snapshot the outgoing version. An error here is logged,
	// not fatal: failing to archive the old blob must not lose the new write.
	BeforeOverwrite func(app core.App, userID string, record *core.Record) error

	// BeforeRead runs just before an existing entry's blob is opened for
	// GET, HEAD or the read side of COPY — drive uses it to flush a live
	// editor room so the bytes served are the ones the editor shows. An
	// error here fails the read: a file that cannot be brought current must
	// not be served as if it were.
	BeforeRead func(app core.App, record *core.Record) error

	// GuardWrite, if set, wraps the blob write of an overwrite. drive runs
	// the write under realtime.WriteItem, which first closes any editor
	// room that has the item open, so the room's next save cannot overwrite
	// the upload. An error fails the PUT. The write loads the record again,
	// since the room's final save changes it.
	GuardWrite func(app core.App, record *core.Record, write func() error) error
}
