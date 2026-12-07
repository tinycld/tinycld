// Package audit provides audit logging for PocketBase record lifecycle events.
// It writes entries to the `audit_logs` collection with field-level diffs,
// delete snapshots, and sensitive-field redaction: hidden fields, a fixed set of
// credential fields, and the fields a collection lists in CollectionConfig.Redact.
//
// Single-org: the process IS one org, so audit rows carry no org field and no
// org resolution runs. Core registers its own collections here; a feature
// package registers its collections by calling RegisterCollection from its own
// server module's Register(app) (see core/docs/audit-log.md).
package audit

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/background"
	"tinycld.org/core/logging"
	"tinycld.org/core/readonly"
)

var log = logging.ForPackage("audit")

const (
	auditDroppedMsg            = "audit row dropped: the server stayed read-only past the wait"
	auditDroppedTerminatingMsg = "audit row dropped: the app is terminating"
)

// jobsPkg names the audit writes' job runner and its logger.
const jobsPkg = "audit"

// LabelExtractor returns a human-readable label for a record.
type LabelExtractor func(record *core.Record) string

// CollectionConfig describes how to audit a single collection.
type CollectionConfig struct {
	// ExtractLabel returns a display label for the record (e.g. contact name,
	// file name). If nil, the default extractor tries common fields (name,
	// title, label, address).
	ExtractLabel LabelExtractor

	// Redact lists fields whose values stay out of the log: a change is still
	// logged with both values replaced by RedactedValue, and a delete snapshot
	// shows RedactedValue. The resource label is not redacted, so ExtractLabel
	// must not read a listed field.
	Redact []string

	// RedactRecord, when set, returns more fields to redact for one record:
	// for a value that is sensitive only on some records (a field the owning
	// package masks per record, say). An update is redacted by the fields
	// it returns for the record before OR after the change, so neither side
	// of a change that makes a record sensitive stays readable. Like Redact,
	// it does not touch the label.
	RedactRecord func(record *core.Record) []string
}

// redactFor returns the fields to redact for a change between the given
// records (nil entries are skipped).
func (c *CollectionConfig) redactFor(records ...*core.Record) []string {
	out := append([]string(nil), c.Redact...)
	if c.RedactRecord == nil {
		return out
	}
	for _, record := range records {
		if record != nil {
			out = append(out, c.RedactRecord(record)...)
		}
	}
	return out
}

// RedactedValue is the one marker for every redacted value, so a reader of
// the log sees that a field changed without seeing its value.
const RedactedValue = "[redacted]"

// Fields that should never appear in diffs.
var redactedFields = map[string]bool{
	"password":        true,
	"passwordConfirm": true,
	"tokenKey":        true,
	"keys":            true,
}

// isRedacted reports whether a field's value must stay out of the audit log.
// A hidden field (an app password hash, a TOTP secret, a passkey public key)
// is one the API never returns, so the audit log must not return it either.
// redact is the collection's own list (CollectionConfig.Redact).
func isRedacted(field core.Field, redact []string) bool {
	return redactedFields[field.GetName()] || field.GetHidden() || slices.Contains(redact, field.GetName())
}

// System fields to skip in diffs.
var systemFields = map[string]bool{
	"id":      true,
	"created": true,
	"updated": true,
}

// RegisterCollection registers audit hooks for a single collection. Call this
// from a package's Register() function to add that package's collections to the
// audit log. Pass nil for config to use default org resolution and label extraction.
func RegisterCollection(app *pocketbase.PocketBase, collectionName string, config *CollectionConfig) {
	bindCollection(app, collectionName, config)
}

// bindCollection takes core.App so a tests.TestApp can bind the hooks.
func bindCollection(app core.App, collectionName string, config *CollectionConfig) {
	if config == nil {
		config = &CollectionConfig{}
	}

	extractLabel := config.ExtractLabel
	if extractLabel == nil {
		extractLabel = DefaultLabelExtractor
	}

	// Bind the runner to the app's terminate now, while the app is still
	// starting: a runner first made after the terminate would never be
	// stopped, and its jobs would outlive the database.
	background.For(app, jobsPkg)

	app.OnRecordCreateRequest(collectionName).BindFunc(func(e *core.RecordRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		record, info := e.Record, requestInfoOf(e.RequestEvent)
		afterCommit(e.App, func() {
			logWhenWritable(app, collectionName, record.Id, func() {
				logCreate(app, record, info, collectionName, extractLabel)
			})
		})
		return nil
	})

	app.OnRecordUpdateRequest(collectionName).BindFunc(func(e *core.RecordRequestEvent) error {
		original := e.Record.Original()
		if err := e.Next(); err != nil {
			return err
		}
		record, info := e.Record, requestInfoOf(e.RequestEvent)
		afterCommit(e.App, func() {
			logWhenWritable(app, collectionName, record.Id, func() {
				logUpdate(app, record, original, info, collectionName, extractLabel, config.redactFor(original, record))
			})
		})
		return nil
	})

	app.OnRecordDeleteRequest(collectionName).BindFunc(func(e *core.RecordRequestEvent) error {
		snapshot := BuildSnapshot(e.Record, config.redactFor(e.Record)...)
		recordID := e.Record.Id
		label := extractLabel(e.Record)
		if err := e.Next(); err != nil {
			return err
		}
		info := requestInfoOf(e.RequestEvent)
		afterCommit(e.App, func() {
			logWhenWritable(app, collectionName, recordID, func() {
				logDelete(app, recordID, label, snapshot, info, collectionName)
			})
		})
		return nil
	})
}

// afterCommit runs write for a change that is certain. Outside a transaction
// the change is committed when the request hook's e.Next() returns, so write
// runs at once. Inside one (a batch request) the change can still roll back
// after every hook returned, so write waits for the commit and is dropped on
// a rollback: an audit row for a change that does not exist is worse than a
// late one.
func afterCommit(app core.App, write func()) {
	txInfo := app.TxInfo()
	if txInfo == nil {
		write()
		return
	}
	txInfo.OnComplete(func(txErr error) error {
		if txErr == nil {
			write()
		}
		return nil
	})
}

// logWhenWritable writes the audit row of a request already accepted, off
// the request goroutine, on the job runner, which holds the app's terminate
// until the write ends. The request may have been accepted just before the
// server went read-only; the row then waits for the mode to end, bounded by
// TailWait or the app's terminate.
func logWhenWritable(app core.App, collectionName, recordID string, write func()) {
	started := background.For(app, jobsPkg).Run("audit row", func(jobCtx context.Context) {
		ctx, cancel := context.WithTimeout(jobCtx, readonly.TailWait)
		defer cancel()
		writeWhenWritable(ctx, app, collectionName, recordID, write)
	})
	if !started {
		// Error, as in writeWhenWritable: a missing audit row is a
		// compliance gap.
		log.Error(auditDroppedTerminatingMsg, "collection", collectionName, "recordID", recordID)
	}
}

// writeWhenWritable logs a dropped row at Error, not Warn: a missing audit
// row is a compliance gap, not a lost courtesy.
func writeWhenWritable(ctx context.Context, app core.App, collectionName, recordID string, write func()) {
	err := readonly.WhenWritable(ctx, app, func() error {
		write()
		return nil
	})
	if err != nil {
		log.Error(auditDroppedMsg, "collection", collectionName, "recordID", recordID, "err", err)
	}
}

// RegisterCollections is a convenience for registering multiple collections
// that all share the same config.
func RegisterCollections(app *pocketbase.PocketBase, names []string, config *CollectionConfig) {
	for _, name := range names {
		RegisterCollection(app, name, config)
	}
}

func logCreate(app core.App, record *core.Record, info requestInfo, collectionName string, extractLabel LabelExtractor) {
	auditRecord := newAuditRecord(app, "created", collectionName, record.Id, extractLabel(record))
	if auditRecord == nil {
		return
	}
	info.apply(auditRecord)

	if err := app.Save(auditRecord); err != nil {
		log.Error("failed to save audit log", "collection", collectionName, "recordID", record.Id, "err", err)
	}
}

func logUpdate(app core.App, record *core.Record, original *core.Record, info requestInfo, collectionName string, extractLabel LabelExtractor, redact []string) {
	auditRecord := newAuditRecord(app, "updated", collectionName, record.Id, extractLabel(record))
	if auditRecord == nil {
		return
	}
	info.apply(auditRecord)

	if original != nil {
		diff := ComputeDiff(original, record, redact...)
		if len(diff) > 0 {
			auditRecord.Set("changes", diff)
		}
	}

	if err := app.Save(auditRecord); err != nil {
		log.Error("failed to save audit log", "collection", collectionName, "recordID", record.Id, "err", err)
	}
}

func logDelete(app core.App, recordID string, label string, snapshot map[string]any, info requestInfo, collectionName string) {
	auditRecord := newAuditRecord(app, "deleted", collectionName, recordID, label)
	if auditRecord == nil {
		return
	}
	auditRecord.Set("snapshot", snapshot)
	info.apply(auditRecord)

	if err := app.Save(auditRecord); err != nil {
		log.Error("failed to save audit log", "collection", collectionName, "recordID", recordID, "err", err)
	}
}

func newAuditRecord(app core.App, action string, resourceType string, resourceID string, label string) *core.Record {
	auditCollection, err := app.FindCollectionByNameOrId("audit_logs")
	if err != nil {
		log.Error("could not find audit_logs collection", "err", err)
		return nil
	}

	r := core.NewRecord(auditCollection)
	r.Set("action", action)
	r.Set("resource_type", resourceType)
	r.Set("resource_id", resourceID)
	r.Set("resource_label", label)
	return r
}

func setRequestInfo(auditRecord *core.Record, re *core.RequestEvent) {
	requestInfoOf(re).apply(auditRecord)
}

// requestInfo is what an audit row records of the request behind it. It is
// read in the request hook, so a tail that waits out read-only mode does not
// hold on to the request.
type requestInfo struct {
	system    bool
	actor     string
	ip        string
	userAgent string
}

func requestInfoOf(re *core.RequestEvent) requestInfo {
	if re == nil {
		return requestInfo{system: true}
	}
	info := requestInfo{ip: re.RealIP(), userAgent: re.Request.UserAgent()}
	if re.Auth != nil && re.Auth.Collection().Name == "users" {
		info.actor = re.Auth.Id
	}
	return info
}

func (info requestInfo) apply(auditRecord *core.Record) {
	if info.system {
		auditRecord.Set("metadata", map[string]any{"source": "system"})
		return
	}
	if info.actor != "" {
		auditRecord.Set("actor", info.actor)
	}
	auditRecord.Set("ip_address", info.ip)
	auditRecord.Set("user_agent", info.userAgent)
}

// --- Label extractors ---

// DefaultLabelExtractor tries common display fields: name, title, label, address.
func DefaultLabelExtractor(record *core.Record) string {
	for _, field := range []string{"name", "title", "label", "address"} {
		if v := record.GetString(field); v != "" {
			return v
		}
	}
	return ""
}

// LabelFromField returns a LabelExtractor that reads a single field.
func LabelFromField(fieldName string) LabelExtractor {
	return func(record *core.Record) string {
		return record.GetString(fieldName)
	}
}

// LabelFromFields returns a LabelExtractor that joins multiple fields with ":".
func LabelFromFields(fieldNames ...string) LabelExtractor {
	return func(record *core.Record) string {
		parts := make([]string, 0, len(fieldNames))
		for _, f := range fieldNames {
			if v := record.GetString(f); v != "" {
				parts = append(parts, v)
			}
		}
		return strings.Join(parts, ":")
	}
}

// --- Diff / Snapshot utilities ---

// ComputeDiff compares original vs current record fields and returns changed
// fields. A changed redacted field (one in redact, a hidden field, or a fixed
// credential field) holds RedactedValue as both values; the "redacted" key
// tells the audit-log screen to draw one marker in place of the pair.
func ComputeDiff(original *core.Record, current *core.Record, redact ...string) map[string]any {
	if original == nil {
		return nil
	}

	diff := map[string]any{}

	for _, field := range current.Collection().Fields {
		fieldName := field.GetName()
		if systemFields[fieldName] {
			continue
		}
		if isRedacted(field, redact) {
			oldVal := original.Get(fieldName)
			newVal := current.Get(fieldName)
			if fieldToString(oldVal) != fieldToString(newVal) {
				diff[fieldName] = map[string]any{
					"before":   RedactedValue,
					"after":    RedactedValue,
					"redacted": true,
				}
			}
			continue
		}

		oldVal := original.Get(fieldName)
		newVal := current.Get(fieldName)

		if fieldToString(oldVal) != fieldToString(newVal) {
			diff[fieldName] = map[string]any{
				"before": oldVal,
				"after":  newVal,
			}
		}
	}

	return diff
}

// BuildSnapshot captures all non-system fields for delete events; a redacted
// field (see ComputeDiff) holds RedactedValue.
func BuildSnapshot(record *core.Record, redact ...string) map[string]any {
	snapshot := map[string]any{}

	for _, field := range record.Collection().Fields {
		fieldName := field.GetName()
		if systemFields[fieldName] {
			continue
		}
		if isRedacted(field, redact) {
			snapshot[fieldName] = RedactedValue
			continue
		}
		snapshot[fieldName] = record.Get(fieldName)
	}

	return snapshot
}

func fieldToString(val any) string {
	if val == nil {
		return ""
	}
	switch v := val.(type) {
	case string:
		return v
	case []string:
		return strings.Join(v, ",")
	default:
		return fmt.Sprintf("%v", v)
	}
}
