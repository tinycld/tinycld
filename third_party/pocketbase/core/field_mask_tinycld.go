package core

import (
	"database/sql/driver"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/inflector"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/search"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"github.com/pocketbase/dbx"
)

// Fork: field masks.
//
// A package that changes what a reader sees of a field (for example in an
// OnRecordEnrich hook) hides the value only in the response. PocketBase still
// evaluates a client's filter and sort against the stored column, so a reader
// could test the hidden text with `?filter=title~"x"`, order by it, or reach
// it through a back-relation or a realtime subscription filter.
//
// A field mask closes that path. When a client-supplied filter or sort of a
// reader who is not a superuser resolves the field, the field reads as
//
//	CASE WHEN EXISTS (<Condition for this row>) THEN <column> ELSE <Value> END
//
// Where it applies: every expression a RecordFieldResolver resolves with
// hidden fields not allowed. That is how PocketBase resolves client input: the
// records list `filter` and `sort` (after its list rule is built), realtime
// subscription filters, and a field reached through a relation or
// back-relation from another collection's filter. (A client filter may not
// use @collection unless it is a superuser's; the mask would cover it too.)
//
// The mask's parameters are bound to the query in UpdateQuery, because a sort
// expression may not carry parameters. A caller that builds a client
// expression and does not call UpdateQuery gets an unbound-parameter error,
// not the real value.
//
// Where it does not apply: collection rules (list, view, create, update,
// delete, manage, and the list rule PocketBase adds for a joined collection)
// resolve with hidden fields allowed, so they read the real column. A rule is
// written by the admin and is not client input. Internal Go lookups
// (FindRecordsByFilter, CanAccessRecord) also read the real column, and so does
// a superuser.
//
// The mask is a Go registration, not a schema option: a schema option can be
// dropped by a dashboard save of the collection, and the mask is a security
// control that must stay in step with the package code that masks the
// response. It lives in the app's store, so a transaction app sees it too.
//
// A masked multi-value field cannot be used with `:each` (the filter is
// refused), because its values are joined as rows, not read as one column.

const fieldMasksStoreKeyPrefix = "@tinycld.fieldMasks."

// FieldMask declares the value a field shows to a reader in client-supplied
// filters and sorts.
type FieldMask struct {
	// Condition is a rule expression on the field's collection. When it is
	// true for the reader and the row, the field reads as its real value.
	// It is resolved like a rule (with hidden fields allowed), against the
	// request of the reader. It must not be empty.
	Condition string

	// Value is what the field reads as when Condition is false. It is bound
	// as a query parameter. A slice, array, map or struct is stored as its
	// JSON text, as a JSON field stores it (e.g. []any{} reads as "[]").
	Value any
}

// SetFieldMask registers mask for the field of the named collection in app.
// A later call for the same field replaces the mask.
func SetFieldMask(app App, collection string, field string, mask FieldMask) error {
	if collection == "" || field == "" {
		return errors.New("field mask: collection and field are required")
	}
	if strings.TrimSpace(mask.Condition) == "" {
		return fmt.Errorf("field mask %s.%s: the condition must not be empty", collection, field)
	}
	value, err := fieldMaskColumnValue(mask.Value)
	if err != nil {
		return fmt.Errorf("field mask %s.%s: %w", collection, field, err)
	}
	mask.Value = value
	app.Store().SetFunc(fieldMasksStoreKeyPrefix+collection, func(old any) any {
		next := map[string]FieldMask{}
		if prev, ok := old.(map[string]FieldMask); ok {
			maps.Copy(next, prev)
		}
		next[field] = mask
		return next
	})
	return nil
}

// fieldMaskColumnValue returns v in the form a column stores it.
func fieldMaskColumnValue(v any) (any, error) {
	if v == nil {
		return nil, nil
	}
	if _, ok := v.(driver.Valuer); ok {
		return v, nil // e.g. types.DateTime
	}
	switch reflect.ValueOf(v).Kind() {
	case reflect.Slice, reflect.Array, reflect.Map, reflect.Struct, reflect.Pointer:
		encoded, err := json.Marshal(v, json.Deterministic(true))
		if err != nil {
			return nil, fmt.Errorf("the masked value cannot be stored as JSON: %w", err)
		}
		return string(encoded), nil
	}
	return v, nil
}

// FieldMasksOf returns the field masks registered for the named collection in
// app, keyed by field name. The map must not be changed.
func FieldMasksOf(app App, collection string) map[string]FieldMask {
	masks, _ := app.Store().Get(fieldMasksStoreKeyPrefix + collection).(map[string]FieldMask)
	return masks
}

// applyFieldMasks wraps a resolved field in its mask when one applies. It runs
// after the runner resolved its field, so the runner's active collection and
// table aliases are those of the field's own table.
func (r *runner) applyFieldMasks(result *search.ResolverResult, err error) (*search.ResolverResult, error) {
	if err != nil || result == nil || !r.fieldMasksApply() {
		return result, err
	}

	masks := FieldMasksOf(r.resolver.app, r.activeCollectionName)
	if len(masks) == 0 {
		return result, nil
	}

	collection, err := r.resolver.loadCollection(r.activeCollectionName)
	if err != nil {
		return nil, fmt.Errorf("failed to resolve field %q", r.fieldName)
	}

	for name, mask := range masks {
		column := inflector.Columnify(name)
		token := "[[" + r.activeTableAlias + "." + column + "]]"
		mmToken := "[[" + r.multiMatchActiveTableAlias + "." + column + "]]"

		// `:each` joins the column's values as rows (see
		// finalizeActivePropsProcessing), so there is no column to wrap.
		eachToken := "[[__je_" + r.activeTableAlias + "_" + column + r.resolver.joinAliasSuffix + ".value]]"
		if result.Identifier == eachToken {
			return nil, fmt.Errorf("non-filterable field %q", name)
		}

		if !strings.Contains(result.Identifier, token) {
			continue
		}

		identifier, err := r.maskIdentifier(collection, mask, result.Identifier, r.activeTableAlias, token)
		if err != nil {
			return nil, err
		}
		result.Identifier = identifier

		if result.MultiMatchSubQuery != nil && strings.Contains(result.MultiMatchSubQuery.ValueIdentifier, mmToken) {
			mm := result.MultiMatchSubQuery
			mmIdentifier, err := r.maskIdentifier(collection, mask, mm.ValueIdentifier, r.multiMatchActiveTableAlias, mmToken)
			if err != nil {
				return nil, err
			}
			mm.ValueIdentifier = mmIdentifier
		}
	}

	return result, nil
}

// fieldMasksApply reports whether this resolver resolves client input for a
// reader who is not a superuser.
func (r *runner) fieldMasksApply() bool {
	if r.resolver.allowHiddenFields {
		return false
	}
	return r.resolver.requestInfo == nil || !r.resolver.requestInfo.HasSuperuserAuth()
}

// maskIdentifier returns identifier guarded by the mask: the identifier as it
// is when the condition holds for the row at alias, else the identifier with
// the column replaced by the bound masked value.
//
// The parameters are bound to the query in UpdateQuery, not returned with the
// result, because a sort expression may not carry parameters.
func (r *runner) maskIdentifier(collection *Collection, mask FieldMask, identifier, alias, token string) (string, error) {
	condition, params, err := r.maskConditionSQL(collection, mask, alias)
	if err != nil {
		return "", err
	}

	valuePlaceholder := "fm" + security.PseudorandomString(10)
	params[valuePlaceholder] = mask.Value
	r.resolver.bindFieldMaskParams(params)

	masked := strings.ReplaceAll(identifier, token, "{:"+valuePlaceholder+"}")

	return "(CASE WHEN " + condition + " THEN " + identifier + " ELSE " + masked + " END)", nil
}

// maskConditionSQL builds `EXISTS (SELECT 1 FROM <table> <own alias> ... WHERE
// <own alias>.id = <alias>.id AND (<condition>))`. The condition's joins stay
// inside the subquery, so they do not multiply the outer rows.
func (r *runner) maskConditionSQL(collection *Collection, mask FieldMask, alias string) (string, dbx.Params, error) {
	ownAlias := "__mask_" + security.PseudorandomString(8)

	condResolver := NewRecordFieldResolver(r.resolver.app, collection, r.resolver.requestInfo, true)
	condResolver.baseCollectionAlias = ownAlias
	condResolver.joinAliasSuffix = security.PseudorandomString(8)

	expr, err := search.FilterData(mask.Condition).BuildExpr(condResolver)
	if err != nil {
		return "", nil, fmt.Errorf("failed to build the mask condition of %s: %w", collection.Name, err)
	}

	query := r.resolver.app.ConcurrentDB().
		Select("(1)").
		From(inflector.Columnify(collection.Name) + " " + ownAlias).
		AndWhere(dbx.NewExp("[[" + ownAlias + ".id]] = [[" + alias + ".id]]")).
		AndWhere(expr)

	if err := condResolver.UpdateQuery(query); err != nil {
		return "", nil, err
	}

	built := query.Build()

	params := dbx.Params{}
	maps.Copy(params, built.Params())

	return "EXISTS (" + built.SQL() + ")", params, nil
}

// bindFieldMaskParams keeps parameters of mask expressions until UpdateQuery
// binds them to the query.
func (r *RecordFieldResolver) bindFieldMaskParams(params dbx.Params) {
	if r.fieldMaskParams == nil {
		r.fieldMaskParams = dbx.Params{}
	}
	maps.Copy(r.fieldMaskParams, params)
}

// updateQueryWithFieldMasks binds the parameters of the mask expressions.
func (r *RecordFieldResolver) updateQueryWithFieldMasks(query *dbx.SelectQuery) {
	if len(r.fieldMaskParams) > 0 {
		query.AndBind(r.fieldMaskParams)
	}
}
