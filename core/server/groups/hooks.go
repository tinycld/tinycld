package groups

import (
	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/logging"
)

var log = logging.ForPackage("groups")

// Register binds the expansion hooks for group_members, users and every
// registered grant table, plus the boot reconcile. Packages must have called
// RegisterGrantTable before this runs, which RegisterSharedCore's position
// after RegisterExtras guarantees.
func Register(app *pocketbase.PocketBase) {
	BindHooks(app)
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if err := Reconcile(e.App); err != nil {
			log.Error("boot reconcile failed", "err", err)
		}
		return e.Next()
	})
}

// BindHooks binds the expansion hooks for group_members, users and every
// grant table registered so far, without the boot reconcile. It is the
// core.App-typed body of Register, so a test of a grant table outside this
// package binds it on a *tests.TestApp, after RegisterGrantTable, to drive
// real expansion.
//
// The REST save path (apis/record_crud.go,
// forms/record_upsert.go) calls SaveWithContext on the plain app with no
// wrapping transaction, and core.App's onRecordSaveExecute opens none either.
// So every handler below that writes derived rows after e.Next() runs both in
// one transaction via nextInTx: a failed derived write rolls back the parent
// row's save/delete too, instead of leaving it committed with nothing (or
// half of the expansion) expanded.
//
// A handler opens that transaction ONLY when it has derived work to do. A
// direct membership row, or a user update that is not a demotion to guest,
// has nothing to expand and must not pay for a write transaction.
func BindHooks(app core.App) {
	app.OnRecordCreate("group_members").BindFunc(func(e *core.RecordEvent) error {
		return nextInTx(e, func(txApp core.App) error {
			return deriveForMember(txApp, e.Record.GetString("group"), e.Record.GetString("user"))
		})
	})
	app.OnRecordDelete("group_members").BindFunc(func(e *core.RecordEvent) error {
		return nextInTx(e, func(txApp core.App) error {
			return removeDerivedForMember(txApp, e.Record.GetString("group"), e.Record.GetString("user"))
		})
	})

	// Listeners run after commit so a package side effect (mail provisioning)
	// never sees an uncommitted membership.
	app.OnRecordAfterCreateSuccess("group_members").BindFunc(func(e *core.RecordEvent) error {
		notify(e.App, e.Record, true)
		return e.Next()
	})
	app.OnRecordAfterDeleteSuccess("group_members").BindFunc(func(e *core.RecordEvent) error {
		notify(e.App, e.Record, false)
		return e.Next()
	})

	// A user demoted to guest leaves every group: guests are never members.
	app.OnRecordUpdate("users").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("role") != "guest" || e.Record.Original().GetString("role") == "guest" {
			return e.Next()
		}
		return nextInTx(e, func(txApp core.App) error {
			return RemoveUserMemberships(txApp, e.Record.Id)
		})
	})

	for _, t := range RegisteredGrantTables() {
		bindGrantTable(app, t)
	}
}

func bindGrantTable(app core.App, t GrantTable) {
	app.OnRecordCreate(t.Collection).BindFunc(func(e *core.RecordEvent) error {
		if !isGrant(e.Record) {
			return e.Next()
		}
		return nextInTx(e, func(txApp core.App) error {
			return expandGrant(txApp, t, e.Record)
		})
	})
	app.OnRecordUpdate(t.Collection).BindFunc(func(e *core.RecordEvent) error {
		if !isGrant(e.Record) {
			return e.Next()
		}
		return nextInTx(e, func(txApp core.App) error {
			return syncDerived(txApp, t, e.Record)
		})
	})
	app.OnRecordDelete(t.Collection).BindFunc(func(e *core.RecordEvent) error {
		if !isGrant(e.Record) {
			return e.Next()
		}
		return nextInTx(e, func(txApp core.App) error {
			return removeDerivedForGrant(txApp, t, e.Record)
		})
	})
}

// nextInTx runs e.Next() and derive in one transaction. RunInTransaction nests
// onto an outer transaction when the caller is already in one (see
// third_party/pocketbase/core/db_tx.go) and starts a fresh one otherwise.
// e.App is set to the transaction app only while the transaction runs. Hooks
// that run after this one returns (the row's after-success hooks, realtime
// among them) must get the app that started the save: the transaction app is
// finished by then, and a realtime access check through it fails and drops
// the event.
func nextInTx(e *core.RecordEvent, derive func(txApp core.App) error) error {
	original := e.App
	defer func() { e.App = original }()
	return original.RunInTransaction(func(txApp core.App) error {
		e.App = txApp
		if err := e.Next(); err != nil {
			return err
		}
		return derive(txApp)
	})
}

func notify(app core.App, member *core.Record, joined bool) {
	notifyMembership(MembershipEvent{
		App:     app,
		UserID:  member.GetString("user"),
		GroupID: member.GetString("group"),
		Joined:  joined,
	})
}
