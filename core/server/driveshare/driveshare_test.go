package driveshare

import (
	"errors"
	"os"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"tinycld.org/core/guestauth"
	"tinycld.org/core/usernames"
)

// setupApp builds the minimal collection graph driveshare touches:
// drive_items (with created_by → users) + drive_shares (item, user, role).
// users ships with NewTestApp().
func setupApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(func() { app.Cleanup() })

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users: %v", err)
	}
	users.Fields.Add(&core.BoolField{Name: "disabled"})
	if err := app.Save(users); err != nil {
		t.Fatalf("add users.disabled: %v", err)
	}

	driveItems := core.NewBaseCollection(driveItemsCollection)
	driveItems.Fields.Add(&core.TextField{Name: "name", Required: true})
	driveItems.Fields.Add(&core.RelationField{
		Name: "created_by", CollectionId: users.Id, MaxSelect: 1,
	})
	if err := app.Save(driveItems); err != nil {
		t.Fatalf("save drive_items: %v", err)
	}

	shares := core.NewBaseCollection(sharesCollection)
	shares.Fields.Add(&core.RelationField{
		Name: "item", Required: true, CollectionId: driveItems.Id, MaxSelect: 1,
	})
	shares.Fields.Add(&core.RelationField{
		Name: "user", Required: true, CollectionId: users.Id, MaxSelect: 1,
	})
	shares.Fields.Add(&core.TextField{Name: "role", Required: true})
	if err := app.Save(shares); err != nil {
		t.Fatalf("save drive_shares: %v", err)
	}
	return app
}

func mkUser(t *testing.T, app *tests.TestApp, email string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	username, err := guestauth.PickAvailableUsername(app, usernames.Derive(email))
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.SetEmail(email)
	r.Set("username", username)
	r.Set("name", strings.Split(email, "@")[0])
	r.SetVerified(true)
	r.SetPassword("Password123!")
	if err := app.Save(r); err != nil {
		t.Fatalf("save user %s: %v", email, err)
	}
	return r
}

// mkItem creates a drive_item. Pass a nil creator for an item with no
// created_by, which isolates the share-row path from the creator branch.
func mkItem(t *testing.T, app *tests.TestApp, creator *core.Record, name string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(driveItemsCollection)
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.Set("name", name)
	if creator != nil {
		r.Set("created_by", creator.Id)
	}
	if err := app.Save(r); err != nil {
		t.Fatalf("save item %s: %v", name, err)
	}
	return r
}

func grant(t *testing.T, app *tests.TestApp, item, user *core.Record, role Role) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(sharesCollection)
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.Set("item", item.Id)
	r.Set("user", user.Id)
	r.Set("role", string(role))
	if err := app.Save(r); err != nil {
		t.Fatalf("save share %s: %v", role, err)
	}
}

// TestResolveRole_Creator pins the `created_by ?= @request.auth.id`
// disjunct that every drive_items rule carries. The creator gets owner
// with no drive_shares row at all — drive's owner-share hook can be
// bypassed by a direct SDK write, so a creator-without-share item is a
// state the system actually reaches.
func TestResolveRole_Creator(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	item := mkItem(t, app, creator, "doc")

	role, err := ResolveRole(app, creator.Id, item.Id)
	if err != nil {
		t.Fatalf("creator: got %v, want nil", err)
	}
	if role != RoleOwner {
		t.Errorf("creator role: got %q, want %q", role, RoleOwner)
	}
}

// TestResolveRole_PicksHighestPrivilege defends against duplicate share
// rows for one (item, user) — e.g. an editor row added on promotion
// without cleaning up the original viewer row. The UNIQUE (item, user)
// index blocks this today; the rows here predate it.
func TestResolveRole_PicksHighestPrivilege(t *testing.T) {
	app := setupApp(t)
	owner := mkUser(t, app, "owner@test.local")
	grantee := mkUser(t, app, "grantee@test.local")
	item := mkItem(t, app, owner, "doc")

	grant(t, app, item, grantee, RoleViewer)
	grant(t, app, item, grantee, RoleEditor)

	role, err := ResolveRole(app, grantee.Id, item.Id)
	if err != nil {
		t.Fatalf("grantee: got %v, want nil", err)
	}
	if role != RoleEditor {
		t.Errorf("role: got %q, want %q", role, RoleEditor)
	}
}

// TestResolveRole_UnknownRoleFailsClosed covers a share row carrying a
// role this build has never heard of. Admitting it would let a future
// migration silently widen access to old binaries.
func TestResolveRole_UnknownRoleFailsClosed(t *testing.T) {
	app := setupApp(t)
	owner := mkUser(t, app, "owner@test.local")
	grantee := mkUser(t, app, "grantee@test.local")
	item := mkItem(t, app, owner, "doc")
	grant(t, app, item, grantee, Role("archivist"))

	role, err := ResolveRole(app, grantee.Id, item.Id)
	if !errors.Is(err, ErrNoAccess) {
		t.Errorf("err: got %v, want ErrNoAccess", err)
	}
	if role != RoleNone {
		t.Errorf("role: got %q, want %q", role, RoleNone)
	}
}

func TestResolveRole_NoShare(t *testing.T) {
	app := setupApp(t)
	owner := mkUser(t, app, "owner@test.local")
	stranger := mkUser(t, app, "stranger@test.local")
	item := mkItem(t, app, owner, "doc")

	if _, err := ResolveRole(app, stranger.Id, item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("stranger: got %v, want ErrNoAccess", err)
	}
}

// TestResolveRole_NonExistentItem asserts a missing item denies rather
// than surfacing a raw DB error — callers branch on ErrNoAccess, and a
// distinguishable error would confirm the item's absence to a prober.
func TestResolveRole_NonExistentItem(t *testing.T) {
	app := setupApp(t)
	user := mkUser(t, app, "user@test.local")

	if _, err := ResolveRole(app, user.Id, "nonexistent000000"); !errors.Is(err, ErrNoAccess) {
		t.Errorf("missing item: got %v, want ErrNoAccess", err)
	}
}

// TestResolveRole_EmptyIDs covers the unauthenticated caller. Each of the
// three call sites open-codes this guard today; core owning it is the
// point of the package.
func TestResolveRole_EmptyIDs(t *testing.T) {
	app := setupApp(t)
	owner := mkUser(t, app, "owner@test.local")
	item := mkItem(t, app, owner, "doc")

	if _, err := ResolveRole(app, "", item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("empty userID: got %v, want ErrNoAccess", err)
	}
	if _, err := ResolveRole(app, owner.Id, ""); !errors.Is(err, ErrNoAccess) {
		t.Errorf("empty itemID: got %v, want ErrNoAccess", err)
	}
	if _, err := ResolveRoleForItem(app, owner.Id, nil); !errors.Is(err, ErrNoAccess) {
		t.Errorf("nil item: got %v, want ErrNoAccess", err)
	}
}

// TestCheckMatrix pins the whole role ladder in one table. This is the
// authorization contract; a change here is a change to what every drive,
// text and calc access path permits.
func TestCheckMatrix(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	ownerShare := mkUser(t, app, "ownershare@test.local")
	editor := mkUser(t, app, "editor@test.local")
	commentor := mkUser(t, app, "commentor@test.local")
	viewer := mkUser(t, app, "viewer@test.local")
	stranger := mkUser(t, app, "stranger@test.local")

	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, ownerShare, RoleOwner)
	grant(t, app, item, editor, RoleEditor)
	grant(t, app, item, commentor, RoleCommentor)
	grant(t, app, item, viewer, RoleViewer)

	cases := []struct {
		name                   string
		userID                 string
		read, write, canDelete bool
	}{
		{"creator (no share row)", creator.Id, true, true, true},
		{"owner share", ownerShare.Id, true, true, true},
		{"editor share", editor.Id, true, true, false},
		// A commentor reads and comments; it never edits. Both halves of that
		// matter and both were wrong: rank() returned 0 for an unrecognized
		// role, so a signed-in commentor was denied even READ on every path
		// this package gates — download tokens, text/calc render, realtime
		// admission — leaving them with less access than an anonymous visitor
		// on the same share link. Meanwhile the collection rules said
		// `role ?!= "viewer"`, which admitted them to UPDATE.
		{"commentor share", commentor.Id, true, false, false},
		{"viewer share", viewer.Id, true, false, false},
		{"no share", stranger.Id, false, false, false},
		{"empty user id", "", false, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := CheckRead(app, tc.userID, item.Id) == nil; got != tc.read {
				t.Errorf("read: got %v, want %v", got, tc.read)
			}
			if got := CheckWrite(app, tc.userID, item.Id) == nil; got != tc.write {
				t.Errorf("write: got %v, want %v", got, tc.write)
			}
			if got := CanWrite(app, tc.userID, item.Id); got != tc.write {
				t.Errorf("CanWrite: got %v, want %v", got, tc.write)
			}
			if got := CheckDelete(app, tc.userID, item.Id) == nil; got != tc.canDelete {
				t.Errorf("delete: got %v, want %v", got, tc.canDelete)
			}
			if got := IsOwner(app, tc.userID, item.Id); got != tc.canDelete {
				t.Errorf("IsOwner: got %v, want %v", got, tc.canDelete)
			}
		})
	}
}

// TestCheckReadItem_MatchesCheckRead guards the pre-loaded-record entry
// point from drifting away from the id-based one.
func TestCheckReadItem_MatchesCheckRead(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	grantee := mkUser(t, app, "grantee@test.local")
	stranger := mkUser(t, app, "stranger@test.local")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, grantee, RoleViewer)

	for _, userID := range []string{creator.Id, grantee.Id, stranger.Id} {
		byID := CheckRead(app, userID, item.Id) == nil
		byItem := CheckReadItem(app, userID, item) == nil
		if byID != byItem {
			t.Errorf("user %s: CheckRead=%v but CheckReadItem=%v", userID, byID, byItem)
		}
	}
}

func TestRoleCanWrite(t *testing.T) {
	cases := []struct {
		role Role
		want bool
	}{
		{RoleOwner, true},
		{RoleEditor, true},
		{RoleCommentor, false},
		{RoleViewer, false},
		{RoleNone, false},
		{Role("archivist"), false},
	}
	for _, tc := range cases {
		if got := tc.role.CanWrite(); got != tc.want {
			t.Errorf("Role(%q).CanWrite(): got %v, want %v", tc.role, got, tc.want)
		}
	}
}

// A commentor's whole purpose is commenting, which requires reading the
// document it comments on. CanRead is what gates realtime room admission and
// the render endpoints, so a commentor ranking as an unknown role locks them
// out of the one thing they exist for.
func TestRoleCanRead(t *testing.T) {
	cases := []struct {
		role Role
		want bool
	}{
		{RoleOwner, true},
		{RoleEditor, true},
		{RoleCommentor, true},
		{RoleViewer, true},
		{RoleNone, false},
		{Role("archivist"), false},
	}
	for _, tc := range cases {
		if got := tc.role.CanRead(); got != tc.want {
			t.Errorf("Role(%q).CanRead(): got %v, want %v", tc.role, got, tc.want)
		}
	}
}

// Roles are ranked so ResolveRole can pick the highest when a user somehow
// holds several share rows. Commentor sits between viewer and editor: strictly
// more than read-only, strictly less than write.
func TestRoleRanking(t *testing.T) {
	if !(rank(RoleOwner) > rank(RoleEditor) &&
		rank(RoleEditor) > rank(RoleCommentor) &&
		rank(RoleCommentor) > rank(RoleViewer) &&
		rank(RoleViewer) > rank(RoleNone)) {
		t.Errorf("role ranking is not strictly ordered: owner=%d editor=%d commentor=%d viewer=%d none=%d",
			rank(RoleOwner), rank(RoleEditor), rank(RoleCommentor), rank(RoleViewer), rank(RoleNone))
	}
}

// And the ranking has to hold end-to-end: a user with both a viewer and a
// commentor row resolves to commentor.
func TestResolveRole_CommentorOutranksViewer(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	both := mkUser(t, app, "both@test.local")
	item := mkItem(t, app, creator, "doc")

	grant(t, app, item, both, RoleViewer)
	grant(t, app, item, both, RoleCommentor)

	role, err := ResolveRole(app, both.Id, item.Id)
	if err != nil {
		t.Fatalf("ResolveRole: %v", err)
	}
	if role != RoleCommentor {
		t.Errorf("role = %q, want %q", role, RoleCommentor)
	}
}

// TestErrNoAccessIsPermission pins the wrapping drive's WebDAV layer
// depends on: it branches on os.ErrPermission to map a denial onto a 403.
func TestErrNoAccessIsPermission(t *testing.T) {
	if !errors.Is(ErrNoAccess, os.ErrPermission) {
		t.Error("ErrNoAccess must wrap os.ErrPermission")
	}
}

// setDisabled flips the suspension flag on an existing user.
func setDisabled(t *testing.T, app *tests.TestApp, user *core.Record) {
	t.Helper()
	user.Set("disabled", true)
	if err := app.Save(user); err != nil {
		t.Fatalf("set disabled: %v", err)
	}
}

// TestResolveRole_DisabledUserDenied pins the suspension gate. Both subjects
// would otherwise pass: the creator via the created_by branch, the sharee via
// a live owner-role row. Suspension has to outrank both, or disabling an
// account would leave its own files (and everything shared with it) reachable
// through WebDAV, the render endpoints and realtime.
func TestResolveRole_DisabledUserDenied(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	sharee := mkUser(t, app, "sharee@test.local")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, sharee, RoleOwner)

	// Sanity: both reach the item while enabled, so a later denial is the
	// flag doing the work rather than a broken fixture.
	if _, err := ResolveRole(app, creator.Id, item.Id); err != nil {
		t.Fatalf("creator before disable: %v", err)
	}
	if _, err := ResolveRole(app, sharee.Id, item.Id); err != nil {
		t.Fatalf("sharee before disable: %v", err)
	}

	setDisabled(t, app, creator)
	setDisabled(t, app, sharee)

	if _, err := ResolveRole(app, creator.Id, item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("disabled creator: got %v, want ErrNoAccess", err)
	}
	if _, err := ResolveRole(app, sharee.Id, item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("disabled sharee: got %v, want ErrNoAccess", err)
	}
	if CanWrite(app, sharee.Id, item.Id) {
		t.Error("disabled owner-share still reports write access")
	}
	if err := CheckDelete(app, creator.Id, item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("disabled creator delete: got %v, want ErrNoAccess", err)
	}
}

// TestResolveRole_UnknownUserFailsClosed covers the isDisabled lookup error
// path: an id that resolves to no users row must deny rather than be treated
// as "not disabled, therefore fine".
func TestResolveRole_UnknownUserFailsClosed(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@test.local")
	item := mkItem(t, app, creator, "doc")

	if _, err := ResolveRole(app, "ghost00000000000", item.Id); !errors.Is(err, ErrNoAccess) {
		t.Errorf("unknown user: got %v, want ErrNoAccess", err)
	}
}

// ParticipantIDs is the inverse of everything above: given only an item, who
// can reach it. Automation's owner resolvers are the caller — the engine uses
// the result to decide whose personal rules fire on a record, so a wrong
// answer runs other users' rules on data they cannot see.

func TestParticipantIDs_CreatorAndShareHolders(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	viewer := mkUser(t, app, "viewer@example.com")
	editor := mkUser(t, app, "editor@example.com")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, viewer, RoleViewer)
	grant(t, app, item, editor, RoleEditor)

	got := ParticipantIDs(app, item.Id)
	want := map[string]bool{creator.Id: true, viewer.Id: true, editor.Id: true}
	if len(got) != len(want) {
		t.Fatalf("got %d participants (%v), want %d", len(got), got, len(want))
	}
	for _, id := range got {
		if !want[id] {
			t.Errorf("unexpected participant %s", id)
		}
	}
}

// The creator needs no share row — same disjunct TestResolveRole_Creator pins.
func TestParticipantIDs_CreatorWithoutShareRow(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "solo@example.com")
	item := mkItem(t, app, creator, "unshared")

	got := ParticipantIDs(app, item.Id)
	if len(got) != 1 || got[0] != creator.Id {
		t.Fatalf("got %v, want just the creator (%s)", got, creator.Id)
	}
}

// A user holding two rows (possible for rows predating the UNIQUE index)
// must appear once — a duplicated owner would dispatch a rule twice.
func TestParticipantIDs_DeduplicatesAndSkipsDoubleCountingTheCreator(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	item := mkItem(t, app, creator, "doc")
	// The creator ALSO holding an explicit share is the normal case: drive's
	// owner-share hook writes one.
	grant(t, app, item, creator, RoleOwner)
	other := mkUser(t, app, "other@example.com")
	grant(t, app, item, other, RoleViewer)
	grant(t, app, item, other, RoleEditor)

	got := ParticipantIDs(app, item.Id)
	if len(got) != 2 {
		t.Fatalf("got %v, want exactly two distinct participants", got)
	}
}

// Suspension outranks ownership everywhere else in this file; it must here
// too, or a disabled account's personal rules keep firing on documents it
// can no longer open.
func TestParticipantIDs_ExcludesSuspendedUsers(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	shared := mkUser(t, app, "shared@example.com")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, shared, RoleEditor)

	shared.Set("disabled", true)
	if err := app.Save(shared); err != nil {
		t.Fatalf("set disabled: %v", err)
	}

	got := ParticipantIDs(app, item.Id)
	if len(got) != 1 || got[0] != creator.Id {
		t.Fatalf("got %v, want only the active creator (%s)", got, creator.Id)
	}
}

func TestParticipantIDs_SuspendedCreatorIsExcluded(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	item := mkItem(t, app, creator, "doc")

	creator.Set("disabled", true)
	if err := app.Save(creator); err != nil {
		t.Fatalf("set disabled: %v", err)
	}

	if got := ParticipantIDs(app, item.Id); len(got) != 0 {
		t.Fatalf("got %v, want none — a suspended creator reaches nothing", got)
	}
}

// Mirrors TestResolveRole_UnknownRoleFailsClosed: a role this build doesn't
// understand grants nothing, so its holder is not a participant.
func TestParticipantIDs_UnknownRoleFailsClosed(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	stranger := mkUser(t, app, "stranger@example.com")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, stranger, Role("archivist"))

	got := ParticipantIDs(app, item.Id)
	if len(got) != 1 || got[0] != creator.Id {
		t.Fatalf("got %v, want only the creator — an unknown role admits nobody", got)
	}
}

func TestParticipantIDs_MissingItemOrEmptyID(t *testing.T) {
	app := setupApp(t)
	if got := ParticipantIDs(app, ""); got != nil {
		t.Errorf("empty id: got %v, want nil", got)
	}
	if got := ParticipantIDs(app, "ghost00000000000"); got != nil {
		t.Errorf("unknown item: got %v, want nil", got)
	}
}

// The set ParticipantIDs returns must be exactly the set ResolveRoleForItem
// grants access to — if the two drift, a resolver hands the engine owners
// who can't actually open the document.
func TestParticipantIDs_AgreesWithResolveRole(t *testing.T) {
	app := setupApp(t)
	creator := mkUser(t, app, "creator@example.com")
	viewer := mkUser(t, app, "viewer@example.com")
	suspended := mkUser(t, app, "suspended@example.com")
	stranger := mkUser(t, app, "stranger@example.com")
	item := mkItem(t, app, creator, "doc")
	grant(t, app, item, viewer, RoleViewer)
	grant(t, app, item, suspended, RoleEditor)
	suspended.Set("disabled", true)
	if err := app.Save(suspended); err != nil {
		t.Fatalf("set disabled: %v", err)
	}

	participants := make(map[string]bool)
	for _, id := range ParticipantIDs(app, item.Id) {
		participants[id] = true
	}

	for _, u := range []*core.Record{creator, viewer, suspended, stranger} {
		_, err := ResolveRole(app, u.Id, item.Id)
		hasAccess := err == nil
		if participants[u.Id] != hasAccess {
			t.Errorf("user %s: participant=%v but ResolveRole access=%v",
				u.Email(), participants[u.Id], hasAccess)
		}
	}
}
