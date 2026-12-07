package caldav

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/inflector"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/search"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"github.com/pocketbase/dbx"
)

// createRuleAdmits reports whether the collection's create rule admits user
// creating record, without writing anything.
//
// It is PocketBase's own dry run (apis/record_crud.go, recordCreate): the
// unsaved record's values become a one-row CTE named like the collection, and
// the rule is built and run as a SELECT against it. No row is saved, no
// record hook fires and no write lock is taken, so it is cheap enough to run
// for every calendar in a listing. A nil rule admits superusers only; an empty
// one admits anyone.
func createRuleAdmits(app core.App, user *core.Record, record *core.Record) (bool, error) {
	collection := record.Collection()
	if user != nil && user.IsSuperuser() {
		return true, nil
	}
	if collection.CreateRule == nil {
		return false, nil
	}
	if *collection.CreateRule == "" {
		return true, nil
	}

	dummy := record.Clone()
	random := "__caldav_create__" + security.PseudorandomString(6)
	if dummy.Id == "" {
		dummy.Id = "__temp_id__" + random
	}
	export, err := dummy.DBExport(app)
	if err != nil {
		return false, fmt.Errorf("caldav: export the dry-run record: %w", err)
	}

	params := make(dbx.Params, len(export))
	selects := make([]string, 0, len(export))
	for k, v := range export {
		k = inflector.Columnify(k)
		param := "__caldav_create__" + k
		params[param] = v
		selects = append(selects, "{:"+param+"} AS [["+k+"]]")
	}

	dummyCollection := *collection
	dummyCollection.Id += random
	dummyCollection.Name += inflector.Columnify(random)

	// Identifiers are the collection's own field names and a random alias;
	// every value is bound.
	withFrom := fmt.Sprintf("WITH {{%s}} as (SELECT %s)", dummyCollection.Name, strings.Join(selects, ","))
	query := app.ConcurrentDB().Select("(1)").PreFragment(withFrom).From(dummyCollection.Name).AndBind(params)

	info := &core.RequestInfo{Auth: user, Method: "POST", Context: core.RequestInfoContextDefault}
	resolver := core.NewRecordFieldResolver(app, &dummyCollection, info, true)
	expr, err := search.FilterData(*dummyCollection.CreateRule).BuildExpr(resolver)
	if err != nil {
		return false, fmt.Errorf("caldav: build the create rule: %w", err)
	}
	query.AndWhere(expr)
	if err := resolver.UpdateQuery(query); err != nil {
		return false, fmt.Errorf("caldav: resolve the create rule: %w", err)
	}

	var exists int
	if err := query.Limit(1).Row(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// No row: the rule refused.
			return false, nil
		}
		return false, fmt.Errorf("caldav: run the create rule: %w", err)
	}
	return exists > 0, nil
}
