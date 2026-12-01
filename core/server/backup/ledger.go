package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	"tinycld.org/core/backup/format"
	"tinycld.org/core/backup/repo"
)

const collection = "backups"

// ledgerPathOverride pins the working directory. Only the package's own tests
// set it: tests.NewTestApp clones its data dir straight into the system temp
// root, so the derived path would be shared by every test app in the process.
var ledgerPathOverride string

// LedgerPath is the directory the engine keeps its working state under —
// the parent of pb_data in every deployment shape (a Docker state dir, a
// single-binary data dir, an organization's own directory).
func LedgerPath(app core.App) string {
	if ledgerPathOverride != "" {
		return ledgerPathOverride
	}
	return filepath.Dir(app.DataDir())
}

func tmpDir(app core.App) string { return filepath.Join(LedgerPath(app), "backup-tmp") }

func newRow(app core.App, kind Kind, initiator, targetHost string) *core.Record {
	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		panic("backups collection missing: " + err.Error())
	}
	r := core.NewRecord(col)
	r.Set("kind", string(kind))
	r.Set("status", "running")
	r.Set("started", types.NowDateTime())
	if initiator != "" {
		r.Set("initiated_by", initiator)
	}
	r.Set("target_host", targetHost)
	return r
}

// finishRow writes a run's terminal state. manifest is nil for a run that
// failed before it had one; the column is then left alone rather than filled
// with a zero-valued manifest, which would read as a real backup of nothing.
func finishRow(app core.App, r *core.Record, status string, res repo.PutResult, errMsg string, manifest *format.Manifest, repository string) error {
	r.Set("status", status)
	r.Set("finished", types.NowDateTime())
	r.Set("bytes", res.Bytes)
	r.Set("uploaded_bytes", res.UploadedBytes)
	r.Set("sha256", res.Sha256)
	r.Set("ref", string(res.Ref))
	r.Set("repository", repository)
	r.Set("error", truncate(errMsg, 2000))
	if manifest != nil {
		r.Set("manifest", *manifest)
	}
	return app.Save(r)
}

// FailedRun records a run that failed before it could start — a scheduled
// backup whose repository could not be opened. Without a row the panel would
// keep saying "last backed up" about an older run and nobody would be told.
func FailedRun(app core.App, kind Kind, repository string, cause error) error {
	row := newRow(app, kind, "", "")
	if err := finishRow(app, row, "failed", repo.PutResult{}, cause.Error(), nil, repository); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(TransferContext(app))
	defer cancel()
	announce(ctx, app, Request{Kind: kind}, row, "failed", cause.Error())
	return nil
}

// truncate cuts to at most n bytes without splitting a rune. The error column
// has a byte limit, and a half-rune would make the message invalid UTF-8.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// HostOnly reduces a signed URL to the part safe to keep. A presigned target
// URL carries its own credentials in the query string, so the ledger records
// where a backup went and nothing more.
func HostOnly(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// MarkInterrupted closes every row a previous process left running. Called
// once per boot with the process start time: a row started before this process
// existed cannot still be running, because the goroutine that owned it died
// with the old process.
func MarkInterrupted(app core.App, bootedAt time.Time) error {
	// PocketBase applies migrations in Serve, after bootstrap, so on a fresh
	// database the collection does not exist yet — and no run can be in it.
	if _, err := app.FindCachedCollectionByNameOrId(collection); errors.Is(err, sql.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	rows, err := app.FindRecordsByFilter(collection, "status = 'running' || status = 'waiting_for_source'", "", 0, 0)
	if err != nil {
		return err
	}
	for _, r := range rows {
		if r.GetDateTime("started").Time().After(bootedAt) {
			continue
		}
		r.Set("status", "interrupted")
		r.Set("finished", types.NowDateTime())
		r.Set("error", "the server restarted before this run finished")
		if err := app.Save(r); err != nil {
			return fmt.Errorf("backup: mark run %s interrupted: %w", r.Id, err)
		}
	}
	return nil
}
