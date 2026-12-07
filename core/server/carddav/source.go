// Package carddav is core's shared CardDAV server. It serves the CardDAV/RFC-6352
// protocol (PROPFIND/REPORT, ETags, Basic-Auth, vCard encode/decode) for any
// feature collection, driven by per-package config: a Source, a Go value the
// package builds and passes to carddav.Register from its Go Register.
//
// Why it lives in core, not per-feature: CardDAV is a protocol server, and a
// protocol server has to be reachable on a port. Core owns the listening
// socket, so anything that must be *bound* belongs to core, where the server
// that composes the packages can open it. That is the rule; it is about ports,
// not about Go being unwelcome.
//
// The config seam: the package registers its Source from its Go Register, and
// core imports no feature package; a package contributes the Source plus, for
// anything a field map can't express, TS record hooks. The vCard codec stays
// Go here — performance-sensitive work belongs in Go — and only the field map
// is data.
//
// Where it runs: in-process, in the app server that the package's Register
// mounts the routes on.
package carddav

// Source describes one feature collection served over CardDAV. One Source maps a
// PocketBase collection to one vCard address book per user, holding the rows
// whose OwnerField is that user's id (singleOrgScope).
type Source struct {
	// Slug is the owning package slug (e.g. "contacts"), for log context.
	Slug string

	// Prefix is the URL path the tree is mounted at, without a trailing slash
	// (e.g. "/dav/contacts"). Mount it under the reserved /dav namespace: the
	// prefix is a literal server route, so a bare package slug would shadow the
	// in-app route of the same name. Discovery (/.well-known/carddav) points
	// here.
	Prefix string

	// Aliases are earlier prefixes the same tree still answers at, so a
	// client set up before the tree moved keeps syncing. Each alias serves
	// the full protocol with hrefs under the alias itself, so a client never
	// meets a path it did not ask for. Optional.
	Aliases []string

	// Collection is the PocketBase collection served as vCards (e.g. "contacts").
	Collection string

	// ListFilter is the PB filter selecting a book's objects, with {:ownerId}
	// bound to the resolved owner (users) id — e.g.
	// `owner = {:ownerId} && deleted_at = ''`.
	ListFilter string

	// Sort is the PB sort expression for listings (e.g. "-updated").
	Sort string

	// OwnerField is the collection field holding the owner reference
	// (a relation to a users row), e.g. "owner".
	OwnerField string

	// UIDField is the collection field holding the vCard UID (e.g. "vcard_uid").
	UIDField string

	// SoftDeleteField, when set, is the field a DELETE stamps (with the current
	// time) instead of hard-deleting, mirroring the web UI. Empty = hard delete.
	// A record with this field set is in the trash: GET, PUT and DELETE by
	// path answer 404 for it, as ListFilter leaves it out of the listing.
	SoftDeleteField string

	// VCard is the declarative record↔vCard field map.
	VCard VCardMap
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

// VCardMap declares how record fields translate to/from vCard properties. It
// covers the common contact shape declaratively; the codec composes FN from the
// name parts and formats REV from the record's updated timestamp.
type VCardMap struct {
	// Version is the vCard version string emitted (e.g. "4.0").
	Version string

	// Name maps the structured N property. Given/Family are record field names.
	Name NameMap

	// Simple maps a single record field to a single-value vCard property. The
	// key is the vCard property name (EMAIL, TEL, ORG, TITLE, NOTE, …); the
	// value is the record field.
	Simple map[string]string

	// RevField is the record field (a datetime) emitted as the REV property.
	RevField string

	// UIDField is the record field emitted as the UID property (e.g.
	// "vcard_uid"). It duplicates Source.UIDField because the codec receives
	// only a VCardMap, never the Source.
	//
	// CardDAV itself does not need UID in the card body — it addresses objects
	// by URL path (backend.go builds `<book>/<uid>.vcf`). A vCard *file* has no
	// path, so without this a file export carries no identity and re-importing
	// it duplicates every record instead of matching. UID is a mandatory
	// property in vCard 4.0 (RFC 6350), so emitting it is also more correct.
	UIDField string
}

// NameMap binds the vCard N (and composed FN) to record name fields.
type NameMap struct {
	Given  string // record field for the given/first name
	Family string // record field for the family/last name
}
