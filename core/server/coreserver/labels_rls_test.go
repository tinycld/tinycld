package coreserver

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"tinycld.org/core/rlstest"
)

// A label is either personal (user = its owner) or shared with the whole
// organization (user = ""). A personal label is its owner's alone: nobody else
// may see or change it. A shared label is read and applied by every member,
// but only an owner or admin may create, rename or delete one, because a
// change reaches everybody's items.
//
// As in guest_rls_test.go the rules are not restated here: the real
// pb_migrations are applied, so a later migration that loosens them turns
// these tests red.

type labelsRLSEnv struct {
	app *tests.TestApp

	admin  *core.Record
	member *core.Record
	other  *core.Record

	adminToken  string
	memberToken string

	shared        *core.Record // user = ""
	mine          *core.Record // the member's own
	othersLabel   *core.Record // another member's
	adminPersonal *core.Record // the admin's own
}

func setupLabelsRLSApp(t *testing.T) *labelsRLSEnv {
	t.Helper()
	app := rlstest.NewMigratedApp(t, rlstest.MigrationsDir(t, "../pb_migrations"))

	env := &labelsRLSEnv{
		app:    app,
		admin:  guestRLSUser(t, app, "admin@test.local", "admin"),
		member: guestRLSUser(t, app, "member@test.local", "member"),
		other:  guestRLSUser(t, app, "other@test.local", "member"),
	}
	var err error
	if env.adminToken, err = env.admin.NewAuthToken(); err != nil {
		t.Fatal(err)
	}
	if env.memberToken, err = env.member.NewAuthToken(); err != nil {
		t.Fatal(err)
	}
	env.shared = labelRow(t, app, "", "SharedLabel")
	env.mine = labelRow(t, app, env.member.Id, "MineLabel")
	env.othersLabel = labelRow(t, app, env.other.Id, "OthersLabel")
	env.adminPersonal = labelRow(t, app, env.admin.Id, "AdminLabel")
	return env
}

func labelRow(t *testing.T, app core.App, userID, name string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("labels")
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.Set("user", userID)
	r.Set("name", name)
	r.Set("color", "#000000")
	if err := app.Save(r); err != nil {
		t.Fatalf("seed label %s: %v", name, err)
	}
	return r
}

func (env *labelsRLSEnv) run(t *testing.T, method, url, token, body string, status int, content, notContent []string) {
	t.Helper()
	// A refusal's body is PocketBase's error JSON, and an ApiScenario with no
	// expected content requires an empty body.
	if content == nil && status >= http.StatusBadRequest {
		content = []string{fmt.Sprintf(`"status":%d`, status)}
	}
	scenario := &tests.ApiScenario{
		Method:                method,
		URL:                   url,
		Headers:               map[string]string{"Authorization": token},
		ExpectedStatus:        status,
		ExpectedContent:       content,
		NotExpectedContent:    notContent,
		TestAppFactory:        func(_ testing.TB) *tests.TestApp { return env.app },
		DisableTestAppCleanup: true,
	}
	if body != "" {
		scenario.Body = strings.NewReader(body)
	}
	scenario.Test(t)
}

const labelsURL = "/api/collections/labels/records"

func TestLabelsRLS_PersonalLabelsAreTheOwnersAlone(t *testing.T) {
	env := setupLabelsRLSApp(t)

	t.Run("list shows shared and own labels only", func(t *testing.T) {
		env.run(t, http.MethodGet, labelsURL, env.memberToken, "", http.StatusOK,
			[]string{`"totalItems":2`, "SharedLabel", "MineLabel"},
			[]string{"OthersLabel", "AdminLabel"})
	})
	t.Run("view of another member's label is not found", func(t *testing.T) {
		env.run(t, http.MethodGet, labelsURL+"/"+env.othersLabel.Id, env.memberToken, "",
			http.StatusNotFound, nil, nil)
	})
	t.Run("an admin does not see a member's personal label either", func(t *testing.T) {
		env.run(t, http.MethodGet, labelsURL, env.adminToken, "", http.StatusOK,
			[]string{"SharedLabel", "AdminLabel"}, []string{"OthersLabel", "MineLabel"})
	})
	t.Run("update of another member's label is refused", func(t *testing.T) {
		env.run(t, http.MethodPatch, labelsURL+"/"+env.othersLabel.Id, env.memberToken,
			`{"name":"Hijacked"}`, http.StatusNotFound, nil, nil)
	})
	t.Run("delete of another member's label is refused", func(t *testing.T) {
		env.run(t, http.MethodDelete, labelsURL+"/"+env.othersLabel.Id, env.memberToken, "",
			http.StatusNotFound, nil, nil)
	})
	t.Run("a member cannot create a label for somebody else", func(t *testing.T) {
		env.run(t, http.MethodPost, labelsURL, env.memberToken,
			`{"name":"Planted","color":"#000000","user":"`+env.other.Id+`"}`,
			http.StatusBadRequest, nil, nil)
	})
	t.Run("a member manages their own label", func(t *testing.T) {
		env.run(t, http.MethodPost, labelsURL, env.memberToken,
			`{"name":"NewMine","color":"#000000","user":"`+env.member.Id+`"}`,
			http.StatusOK, []string{"NewMine"}, nil)
		env.run(t, http.MethodPatch, labelsURL+"/"+env.mine.Id, env.memberToken,
			`{"name":"RenamedMine"}`, http.StatusOK, []string{"RenamedMine"}, nil)
	})
	t.Run("a member cannot turn their own label into a shared one", func(t *testing.T) {
		env.run(t, http.MethodPatch, labelsURL+"/"+env.mine.Id, env.memberToken,
			`{"user":""}`, http.StatusNotFound, nil, nil)
	})
}

func TestLabelsRLS_OnlyAdminsManageSharedLabels(t *testing.T) {
	env := setupLabelsRLSApp(t)

	t.Run("a member cannot create a shared label", func(t *testing.T) {
		env.run(t, http.MethodPost, labelsURL, env.memberToken,
			`{"name":"MemberShared","color":"#000000","user":""}`,
			http.StatusBadRequest, nil, nil)
	})
	t.Run("a member cannot rename a shared label", func(t *testing.T) {
		env.run(t, http.MethodPatch, labelsURL+"/"+env.shared.Id, env.memberToken,
			`{"name":"Renamed"}`, http.StatusNotFound, nil, nil)
	})
	t.Run("a member cannot delete a shared label", func(t *testing.T) {
		env.run(t, http.MethodDelete, labelsURL+"/"+env.shared.Id, env.memberToken, "",
			http.StatusNotFound, nil, nil)
	})
	t.Run("an admin creates, renames and deletes a shared label", func(t *testing.T) {
		env.run(t, http.MethodPost, labelsURL, env.adminToken,
			`{"name":"AdminShared","color":"#000000","user":""}`,
			http.StatusOK, []string{"AdminShared"}, nil)
		env.run(t, http.MethodPatch, labelsURL+"/"+env.shared.Id, env.adminToken,
			`{"name":"RenamedShared"}`, http.StatusOK, []string{"RenamedShared"}, nil)
		env.run(t, http.MethodDelete, labelsURL+"/"+env.shared.Id, env.adminToken, "",
			http.StatusNoContent, nil, nil)
	})
	t.Run("an admin cannot change a member's personal label", func(t *testing.T) {
		env.run(t, http.MethodPatch, labelsURL+"/"+env.othersLabel.Id, env.adminToken,
			`{"name":"Taken"}`, http.StatusNotFound, nil, nil)
	})
}

const assignmentsURL = "/api/collections/label_assignments/records"

func assignmentBody(labelID, userID string) string {
	return `{"label":"` + labelID + `","record_id":"rec1","collection":"widgets","user":"` + userID + `"}`
}

// An assignment applies a label to the caller's own item. The label must be
// one the caller may use: a shared label or their own. Another member's
// personal label is theirs alone, even to somebody who learned its id.
func TestLabelsRLS_AssignOnlyUsableLabels(t *testing.T) {
	env := setupLabelsRLSApp(t)

	t.Run("a member applies a shared label", func(t *testing.T) {
		env.run(t, http.MethodPost, assignmentsURL, env.memberToken,
			assignmentBody(env.shared.Id, env.member.Id), http.StatusOK, []string{env.shared.Id}, nil)
	})
	t.Run("a member applies their own label", func(t *testing.T) {
		env.run(t, http.MethodPost, assignmentsURL, env.memberToken,
			assignmentBody(env.mine.Id, env.member.Id), http.StatusOK, []string{env.mine.Id}, nil)
	})
	t.Run("a member cannot apply another member's personal label", func(t *testing.T) {
		env.run(t, http.MethodPost, assignmentsURL, env.memberToken,
			assignmentBody(env.othersLabel.Id, env.member.Id), http.StatusBadRequest, nil, nil)
	})
	t.Run("an admin cannot apply a member's personal label either", func(t *testing.T) {
		env.run(t, http.MethodPost, assignmentsURL, env.adminToken,
			assignmentBody(env.othersLabel.Id, env.admin.Id), http.StatusBadRequest, nil, nil)
	})
	t.Run("an update cannot move an assignment to another member's label", func(t *testing.T) {
		col, err := env.app.FindCollectionByNameOrId("label_assignments")
		if err != nil {
			t.Fatal(err)
		}
		a := core.NewRecord(col)
		a.Set("label", env.shared.Id)
		a.Set("record_id", "rec2")
		a.Set("collection", "widgets")
		a.Set("user", env.member.Id)
		if err := env.app.Save(a); err != nil {
			t.Fatal(err)
		}
		env.run(t, http.MethodPatch, assignmentsURL+"/"+a.Id, env.memberToken,
			`{"label":"`+env.othersLabel.Id+`"}`, http.StatusNotFound, nil, nil)
		env.run(t, http.MethodPatch, assignmentsURL+"/"+a.Id, env.memberToken,
			`{"label":"`+env.mine.Id+`"}`, http.StatusOK, []string{env.mine.Id}, nil)
	})
}

// A guest cannot read a shared label (2090000018), so it cannot apply one
// either, nor move an assignment onto one.
func TestLabelsRLS_GuestsCannotApplySharedLabels(t *testing.T) {
	env := setupLabelsRLSApp(t)
	guest := guestRLSUser(t, env.app, "guest@test.local", "guest")
	guestToken, err := guest.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	t.Run("a guest cannot apply a shared label", func(t *testing.T) {
		env.run(t, http.MethodPost, assignmentsURL, guestToken,
			assignmentBody(env.shared.Id, guest.Id), http.StatusBadRequest, nil, nil)
	})
	t.Run("a guest cannot move an assignment onto a shared label", func(t *testing.T) {
		guestLabel := labelRow(t, env.app, guest.Id, "GuestLabel")
		col, err := env.app.FindCollectionByNameOrId("label_assignments")
		if err != nil {
			t.Fatal(err)
		}
		a := core.NewRecord(col)
		a.Set("label", guestLabel.Id)
		a.Set("record_id", "rec3")
		a.Set("collection", "widgets")
		a.Set("user", guest.Id)
		if err := env.app.Save(a); err != nil {
			t.Fatal(err)
		}
		env.run(t, http.MethodPatch, assignmentsURL+"/"+a.Id, guestToken,
			`{"label":"`+env.shared.Id+`"}`, http.StatusNotFound, nil, nil)
	})
}
