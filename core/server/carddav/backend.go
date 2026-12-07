package carddav

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
	"github.com/emersion/go-vcard"
	"github.com/emersion/go-webdav"
	"github.com/emersion/go-webdav/carddav"
	"github.com/google/uuid"

	"tinycld.org/core/davauth"
	"tinycld.org/core/davcond"
	"tinycld.org/core/logging"
	"tinycld.org/core/pkgaccess"
)

var log = logging.ForPackage("carddav")

// requirePkgWrite refuses the write when the caller's org_pkg_access level
// for this source's package is not full. CardDAV bypasses the REST layer
// (where core's request-hook guard lives), so a readonly user's address-book
// client could otherwise still create, edit, and delete contacts. Reads are
// untouched: readonly means read.
func (b *Backend) requirePkgWrite(user *core.Record, src Source) error {
	if err := pkgaccess.WriteError(b.app, user, src.Slug); err != nil {
		return webdav.NewHTTPError(http.StatusForbidden, err)
	}
	return nil
}

type contextKey string

const httpRequestKey contextKey = "httpRequest"

// Backend is a generic carddav.Backend serving one feature collection as
// vCards at one mount (the Source's Prefix, or one of its Aliases). Through
// singleOrgScope each authenticated user sees exactly one address book, whose
// objects are the Source collection's rows they own (owner = the user's id).
type Backend struct {
	app   core.App
	src   Source
	scope OrgScope
}

// newBackend builds the backend for one mount of a Source: every path it
// answers with (principal, home set, book, objects) is under mount.Prefix.
func newBackend(app core.App, mount Source) *Backend {
	return &Backend{
		app:   app,
		src:   mount,
		scope: singleOrgScope{prefix: mount.Prefix, bookSegment: "default"},
	}
}

// source returns the Source backing the address book.
func (b *Backend) source() (Source, bool) {
	return b.src, b.src.Collection != ""
}

func (b *Backend) CurrentUserPrincipal(ctx context.Context) (string, error) {
	if _, err := b.authFromContext(ctx); err != nil {
		return "", err
	}
	return b.src.Prefix + "/u/", nil
}

func (b *Backend) AddressBookHomeSetPath(ctx context.Context) (string, error) {
	if _, err := b.authFromContext(ctx); err != nil {
		return "", err
	}
	return b.src.Prefix + "/u/ab/", nil
}

func (b *Backend) ListAddressBooks(ctx context.Context) ([]carddav.AddressBook, error) {
	user, err := b.authFromContext(ctx)
	if err != nil {
		return nil, err
	}

	scoped, err := b.scope.Books(b.app, user)
	if err != nil {
		return nil, err
	}
	books := make([]carddav.AddressBook, len(scoped))
	for i, bk := range scoped {
		books[i] = carddav.AddressBook{Path: bk.Path, Name: bk.Name, Description: bk.Description}
	}
	return books, nil
}

func (b *Backend) GetAddressBook(ctx context.Context, path string) (*carddav.AddressBook, error) {
	books, err := b.ListAddressBooks(ctx)
	if err != nil {
		return nil, err
	}
	for _, book := range books {
		if book.Path == path {
			return &book, nil
		}
	}
	return nil, fmt.Errorf("address book not found")
}

func (b *Backend) CreateAddressBook(_ context.Context, _ *carddav.AddressBook) error {
	return fmt.Errorf("creating address books is not supported")
}

func (b *Backend) DeleteAddressBook(_ context.Context, _ string) error {
	return fmt.Errorf("deleting address books is not supported")
}

func (b *Backend) ListAddressObjects(ctx context.Context, path string, req *carddav.AddressDataRequest) ([]carddav.AddressObject, error) {
	src, ok := b.source()
	if !ok {
		return nil, fmt.Errorf("no carddav source registered")
	}
	user, err := b.authFromContext(ctx)
	if err != nil {
		return nil, err
	}
	ownerID, bookPath, err := b.scope.ResolveBook(b.app, user)
	if err != nil {
		return nil, err
	}

	records, err := b.app.FindRecordsByFilter(src.Collection, src.ListFilter, src.Sort, 0, 0,
		map[string]any{"ownerId": ownerID})
	if err != nil {
		return nil, err
	}

	objects := make([]carddav.AddressObject, 0, len(records))
	for _, record := range records {
		// Backfill uid for records created before the autogen hook existed.
		if record.GetString(src.UIDField) == "" {
			record.Set(src.UIDField, "urn:uuid:"+uuid.NewString())
			_ = b.app.Save(record)
		}
		obj, err := b.recordToAddressObject(src, record, bookPath, req)
		if err != nil {
			continue
		}
		objects = append(objects, *obj)
	}

	return objects, nil
}

func (b *Backend) GetAddressObject(ctx context.Context, path string, req *carddav.AddressDataRequest) (*carddav.AddressObject, error) {
	src, ok := b.source()
	if !ok {
		return nil, fmt.Errorf("no carddav source registered")
	}
	record, bookPath, err := b.resolveObjectByPath(ctx, src, path)
	if err != nil {
		return nil, err
	}
	return b.recordToAddressObject(src, record, bookPath, req)
}

func (b *Backend) QueryAddressObjects(ctx context.Context, path string, query *carddav.AddressBookQuery) ([]carddav.AddressObject, error) {
	return b.ListAddressObjects(ctx, path, &query.DataRequest)
}

func (b *Backend) PutAddressObject(ctx context.Context, path string, card vcard.Card, opts *carddav.PutAddressObjectOptions) (*carddav.AddressObject, error) {
	src, ok := b.source()
	if !ok {
		return nil, fmt.Errorf("no carddav source registered")
	}
	user, err := b.authFromContext(ctx)
	if err != nil {
		return nil, err
	}

	uid := card.Value(vcard.FieldUID)

	if err := b.requirePkgWrite(user, src); err != nil {
		return nil, err
	}

	existing, bookPath, _ := b.lookupObjectByPath(ctx, src, path)
	// A trashed contact still holds its UID, so a PUT to its path must not
	// fall through to the create branch either: answer as if it were absent.
	if existing != nil && src.isTrashed(existing) {
		return nil, errNotFound
	}

	if opts != nil {
		// The stored ETag is the record's `updated` stamp (see
		// recordToAddressObject); enforce the client's conditional headers
		// against it or a concurrent edit silently loses to last-writer-wins.
		etag := ""
		if existing != nil {
			etag = existing.GetString("updated")
		}
		if err := davcond.Check(opts.IfNoneMatch, opts.IfMatch, etag, existing != nil); err != nil {
			return nil, err
		}
	}

	if existing != nil {
		ApplyVCardToRecord(card, existing, src.VCard)
		if err := b.saveAuthorized(user, existing, ruleUpdate); err != nil {
			return nil, err
		}
		return b.recordToAddressObject(src, existing, bookPath, nil)
	}

	ownerID, newBookPath, err := b.scope.ResolveBook(b.app, user)
	if err != nil {
		return nil, fmt.Errorf("cannot find org membership: %w", err)
	}

	collection, err := b.app.FindCollectionByNameOrId(src.Collection)
	if err != nil {
		return nil, err
	}

	record := core.NewRecord(collection)
	if uid == "" {
		uid = "urn:uuid:" + uuid.NewString()
	}
	record.Set(src.UIDField, uid)
	record.Set(src.OwnerField, ownerID)
	ApplyVCardToRecord(card, record, src.VCard)

	if err := b.saveAuthorized(user, record, ruleCreate); err != nil {
		return nil, err
	}

	return b.recordToAddressObject(src, record, newBookPath, nil)
}

// ruleKind selects which of a collection's access rules a write is judged by.
type ruleKind int

const (
	ruleCreate ruleKind = iota
	ruleUpdate
)

// errNotFound is what a missing, trashed, or other-owner object resolves to.
// Wrapped in a go-webdav HTTPError so the handler sends 404; a plain error
// becomes a 500.
var errNotFound = webdav.NewHTTPError(http.StatusNotFound, errors.New("carddav: object not found"))

// errDenied is returned when a collection rule refuses the write. Distinct
// from a validation or storage failure so callers can tell "you may not" from
// "it did not work". Wrapped in a go-webdav HTTPError so the handler sends
// 403; a plain error becomes a 500, which a client reads as a server fault.
var errDenied = webdav.NewHTTPError(http.StatusForbidden, errors.New("carddav: write denied by collection rule"))

// saveAuthorized persists a record only if the collection's own rule admits it.
//
// CardDAV does not go through PocketBase's REST layer, so no rule is applied
// for us. Reimplementing the check in Go would mean two definitions of the same
// permission, free to drift — and drift is not hypothetical here: the write
// path previously evaluated nothing at all and was correct only because the
// collection happened to be owner-scoped. Ask the rule engine the same question
// the REST API would.
//
// The save happens inside a transaction and rolls back on refusal, because
// CanAccessRecord evaluates a rule as a query filtered to `id = record.Id`: an
// unsaved record matches nothing, so every create rule would deny. This is what
// PocketBase's own record-create API does, and what core/webdav and core/caldav
// both do.
func (b *Backend) saveAuthorized(user *core.Record, record *core.Record, kind ruleKind) error {
	method := http.MethodPost
	if kind == ruleUpdate {
		method = http.MethodPatch
	}

	err := b.app.RunInTransaction(func(txApp core.App) error {
		if err := txApp.Save(record); err != nil {
			return err
		}

		var rule *string
		if kind == ruleCreate {
			rule = record.Collection().CreateRule
		} else {
			rule = record.Collection().UpdateRule
		}

		ok, err := txApp.CanAccessRecord(record, &core.RequestInfo{
			Auth:    user,
			Method:  method,
			Context: core.RequestInfoContextDefault,
		}, rule)
		if err != nil {
			// An unevaluable rule must not fail open.
			log.Warn("rule evaluation failed",
				"recordID", record.Id, "err", err)
			return errDenied
		}
		if !ok {
			return errDenied
		}
		return nil
	})

	if errors.Is(err, errDenied) {
		return errDenied
	}
	return err
}

func (b *Backend) DeleteAddressObject(ctx context.Context, path string) error {
	src, ok := b.source()
	if !ok {
		return fmt.Errorf("no carddav source registered")
	}
	user, err := b.authFromContext(ctx)
	if err != nil {
		return err
	}
	if err := b.requirePkgWrite(user, src); err != nil {
		return err
	}
	record, _, err := b.resolveObjectByPath(ctx, src, path)
	if err != nil {
		return err
	}
	// Soft-delete (when configured) keeps a CardDAV DELETE consistent with the
	// web UI so the record stays restorable instead of being lost. It is an
	// update of the row, so the UpdateRule decides it, the same as a PUT edit.
	if src.SoftDeleteField != "" {
		record.Set(src.SoftDeleteField, types.NowDateTime())
		return b.saveAuthorized(user, record, ruleUpdate)
	}
	return b.deleteAuthorized(user, record)
}

// deleteAuthorized removes a record only if the collection's DeleteRule admits
// it. The row already exists, so unlike a create the rule can be asked before
// the write.
func (b *Backend) deleteAuthorized(user *core.Record, record *core.Record) error {
	ok, err := b.app.CanAccessRecord(record, &core.RequestInfo{
		Auth:    user,
		Method:  http.MethodDelete,
		Context: core.RequestInfoContextDefault,
	}, record.Collection().DeleteRule)
	if err != nil {
		// An unevaluable rule must not fail open.
		log.Warn("rule evaluation failed", "recordID", record.Id, "err", err)
		return errDenied
	}
	if !ok {
		return errDenied
	}
	return b.app.Delete(record)
}

func (b *Backend) authFromContext(ctx context.Context) (*core.Record, error) {
	r, ok := ctx.Value(httpRequestKey).(*http.Request)
	if !ok {
		return nil, davauth.ErrUnauthorized
	}
	// The route wrapper already authenticated and settled the per-request
	// cache (and recorded the failure/success for rate limiting), so this
	// resolves from the cache without another bcrypt. It stays fail-closed as
	// a backstop for any caller that reaches the backend without the wrapper.
	return davauth.Authenticate(b.app, r)
}

func (b *Backend) recordToAddressObject(src Source, record *core.Record, bookPath string, _ *carddav.AddressDataRequest) (*carddav.AddressObject, error) {
	card := RecordToVCard(record, src.VCard)

	var buf bytes.Buffer
	if err := vcard.NewEncoder(&buf).Encode(card); err != nil {
		return nil, err
	}

	modTime := time.Time{}
	if updated := record.GetString("updated"); updated != "" {
		if t, err := time.Parse(pbTimeLayout, updated); err == nil {
			modTime = t
		}
	}

	uid := record.GetString(src.UIDField)
	return &carddav.AddressObject{
		Path:          bookPath + uid + ".vcf",
		ModTime:       modTime,
		ContentLength: int64(buf.Len()),
		ETag:          record.GetString("updated"),
		Card:          card,
	}, nil
}

// resolveObjectByPath finds the caller's live object at path. A trashed object
// is absent from the listing (ListFilter), so it is absent by path too.
func (b *Backend) resolveObjectByPath(ctx context.Context, src Source, path string) (*core.Record, string, error) {
	record, bookPath, err := b.lookupObjectByPath(ctx, src, path)
	if err != nil {
		return nil, "", err
	}
	if src.isTrashed(record) {
		return nil, "", errNotFound
	}
	return record, bookPath, nil
}

// lookupObjectByPath finds the caller's object at path, trashed or not. Only
// PutAddressObject needs the trashed row, to refuse a create that would reuse
// its UID; every other caller goes through resolveObjectByPath.
func (b *Backend) lookupObjectByPath(ctx context.Context, src Source, path string) (*core.Record, string, error) {
	user, err := b.authFromContext(ctx)
	if err != nil {
		return nil, "", err
	}

	ownerID, bookPath, err := b.scope.ResolveBook(b.app, user)
	if err != nil {
		return nil, "", err
	}

	uid := extractVCardUID(bookPath, path)
	if uid == "" {
		return nil, "", errNotFound
	}

	records, err := b.app.FindRecordsByFilter(src.Collection,
		src.UIDField+" = {:uid} && "+src.OwnerField+" = {:ownerId}", "", 1, 0,
		map[string]any{"uid": uid, "ownerId": ownerID})
	if err != nil || len(records) == 0 {
		return nil, "", errNotFound
	}

	return records[0], bookPath, nil
}

// isTrashed reports whether a record carries the Source's soft-delete stamp.
// Always false for a Source that hard-deletes.
func (s Source) isTrashed(record *core.Record) bool {
	return s.SoftDeleteField != "" && record.GetString(s.SoftDeleteField) != ""
}

// extractVCardUID gets the vCard UID from {bookPath}{uid}.vcf, where bookPath
// is the book under the mount the request came in on (e.g.
// /dav/contacts/u/ab/default/). Anything outside that book has no UID.
func extractVCardUID(bookPath, path string) string {
	name, ok := strings.CutPrefix(path, bookPath)
	if !ok || name == "" || strings.Contains(name, "/") {
		return ""
	}
	return strings.TrimSuffix(name, ".vcf")
}
