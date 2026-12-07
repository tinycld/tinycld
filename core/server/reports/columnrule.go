package reports

import (
	"fmt"
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/dbutils"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/search"
	"github.com/ganigeorgiev/fexpr"
	"github.com/pocketbase/dbx"
)

// columnTerm is the one term of a column rule (columnTermOf): a field of
// another collection's row, read through an @collection alias, equal ("?=")
// to a column of the rule's own row.
type columnTerm struct {
	// column is the field of the rule's own row.
	column string
	// grant is the @collection field, as the rule writes it.
	grant string
}

// grantField is an @collection field with no path past it and no modifier:
// "@collection.name.field" or "@collection.name:alias.field".
var grantField = regexp.MustCompile(`^@collection\.\w+(:\w+)?\.\w+$`)

// columnTermOf finds the term of a column rule: a rule whose terms are joined
// by AND, where one term reads the row as "<grant field> ?= <column>" (either
// side) and no other term reads the row. Such a rule allows a row exactly when
// its column is one of the grant field's values in the joined rows that meet
// every other term, a list that does not depend on the row. Any other rule
// (an OR around the row's term, a second read of the row, an operator other
// than "?=", a relation path, a multi-valued column) gives false.
//
// "=" with no "?" is not this shape: PocketBase holds it against every joined
// row, not one.
func columnTermOf(rule string, col *core.Collection) (columnTerm, bool) {
	groups, err := fexpr.Parse(rule)
	if err != nil {
		return columnTerm{}, false
	}
	var found columnTerm
	terms := 0
	for _, term := range conjuncts(groups) {
		names := rowNamesOf(term, col)
		if len(names) == 0 {
			continue
		}
		terms++
		expr, ok := term.(fexpr.Expr)
		if !ok || expr.Op != fexpr.SignAnyEq || len(names) != 1 {
			return columnTerm{}, false
		}
		left, right := expr.Left, expr.Right
		if right.Literal != names[0] {
			left, right = right, left
		}
		if left.Type != fexpr.TokenIdentifier || !grantField.MatchString(left.Literal) ||
			right.Type != fexpr.TokenIdentifier || right.Literal != names[0] {
			return columnTerm{}, false
		}
		found = columnTerm{column: right.Literal, grant: left.Literal}
	}
	if terms != 1 || !isScalarColumn(col, found.column) {
		return columnTerm{}, false
	}
	return found, true
}

// conjuncts are the terms of groups joined by AND, each an fexpr.Expr or a
// group: a group whose parts are all joined by AND gives its parts, and a list
// that holds an OR is one term, since PocketBase writes it as it is parsed and
// SQL binds AND before OR.
func conjuncts(groups []fexpr.ExprGroup) []any {
	for i, g := range groups {
		if i > 0 && g.Join != fexpr.JoinAnd {
			return []any{groups}
		}
	}
	var out []any
	for _, g := range groups {
		switch item := g.Item.(type) {
		case fexpr.Expr:
			out = append(out, item)
		case fexpr.ExprGroup:
			out = append(out, conjuncts([]fexpr.ExprGroup{item})...)
		case []fexpr.ExprGroup:
			out = append(out, conjuncts(item)...)
		default:
			// An item of a kind not known here is kept as a term that reads
			// the row, so the rule keeps its general form.
			out = append(out, item)
		}
	}
	return out
}

// rowNamesOf lists the identifiers of term that name the rule's own row: every
// identifier but the request's and other collections' ("@..."), and true,
// false and null where the collection has no field of that name (PocketBase
// then reads them as constants). A term of a kind not known here reads the
// row.
func rowNamesOf(term any, col *core.Collection) []string {
	var names []string
	var token func(t fexpr.Token)
	token = func(t fexpr.Token) {
		switch t.Type {
		case fexpr.TokenIdentifier:
			if strings.HasPrefix(t.Literal, "@") {
				return
			}
			switch strings.ToLower(t.Literal) {
			case "true", "false", "null":
				if col.Fields.GetByName(t.Literal) == nil {
					return
				}
			}
			names = append(names, t.Literal)
		case fexpr.TokenFunction:
			args, _ := t.Meta.([]fexpr.Token)
			for _, a := range args {
				token(a)
			}
		}
	}
	var walk func(item any)
	walk = func(item any) {
		switch v := item.(type) {
		case fexpr.Expr:
			token(v.Left)
			token(v.Right)
		case fexpr.ExprGroup:
			walk(v.Item)
		case []fexpr.ExprGroup:
			for _, g := range v {
				walk(g.Item)
			}
		default:
			names = append(names, fmt.Sprintf("%T", item))
		}
	}
	walk(term)
	return names
}

// isScalarColumn reports whether name is a field of col stored as one plain
// value in its own column. A multi-valued field (stored as JSON) is compared
// through json_each, which reads the row.
func isScalarColumn(col *core.Collection, name string) bool {
	switch f := col.Fields.GetByName(name).(type) {
	case *core.TextField, *core.EmailField, *core.URLField, *core.NumberField,
		*core.BoolField, *core.DateField, *core.AutodateField, *core.EditorField:
		return true
	case *core.SelectField:
		return !f.IsMultiple()
	case *core.RelationField:
		return !f.IsMultiple()
	}
	return false
}

// columnSwap is the rule resolver of a column rule's list: the row's column
// resolves to the grant field, so the column's term compares the grant field
// with itself and always holds, and every other term stays as written.
type columnSwap struct {
	*ruleNames
	term  columnTerm
	grant *search.ResolverResult
}

func (r *columnSwap) Resolve(field string) (*search.ResolverResult, error) {
	if field == r.term.column {
		swapped := *r.grant
		return &swapped, nil
	}
	return r.ruleNames.Resolve(field)
}

// maxRuleValues is the most values a column rule's list is bound with
// (ruleForm.sent). A longer list keeps the rule's list in the statement: one
// placeholder for each value would make a statement too large to prepare
// well, and SQLite limits the number of placeholders.
const maxRuleValues = 500

// columnForm writes a column rule (columnTermOf) as the rows whose column is
// in one list, the grant field's values in the joined rows that meet every
// other term of the rule. The rule in full holds the list:
//
//	SELECT t.* FROM t WHERE +COALESCE(t.column, '') IN
//	    (SELECT COALESCE(grant, '') FROM (SELECT 1) __rule <joins> WHERE <rule>)
//
// and the form's values query is the same list, DISTINCT and capped one past
// maxRuleValues, which a run asks once and binds in place of the list
// (ruleForm.sent). The list reads no row of t, and the unary + keeps SQLite
// from driving the read of t by it: t is read through its own indexes for the
// report's filters. The grant field's conditions and its value are one joined
// row, as in the rule. Both sides keep the COALESCE of PocketBase's
// comparison, so an empty column and a missing value compare as the rule
// compares them.
//
// ok is false when the rule cannot be written so (a part of PocketBase's
// comparison other than the plain one, a term that reads the row after all);
// the caller keeps the general form.
func columnForm(app core.App, col *core.Collection, info *core.RequestInfo, term columnTerm) (ruleForm, bool, error) {
	names := &ruleNames{RecordFieldResolver: core.NewRecordFieldResolver(app, col, info, true)}
	row, err := names.RecordFieldResolver.Resolve(term.column)
	if err != nil {
		return ruleForm{}, false, nil
	}
	grant, err := names.Resolve(term.grant)
	if err != nil {
		return ruleForm{}, false, nil
	}
	// The plain comparison is COALESCE(a, '') = COALESCE(b, ''): a side with no
	// null fallback, a bound value, or a side PocketBase wraps after the build
	// is written some other way.
	for _, side := range []*search.ResolverResult{row, grant} {
		if side.NullFallback == search.NullFallbackDisabled || side.AfterBuild != nil || len(side.Params) > 0 {
			return ruleForm{}, false, nil
		}
	}
	if row.MultiMatchSubQuery != nil || row.Identifier != "[["+col.Name+"."+term.column+"]]" {
		return ruleForm{}, false, nil
	}
	swap := &columnSwap{ruleNames: names, term: term, grant: grant}
	expr, err := search.FilterData(*col.ListRule).BuildExpr(swap)
	if err != nil {
		return ruleForm{}, false, fmt.Errorf("the list rule of %q cannot be built: %w", col.Name, err)
	}
	if !names.readsNoRow() {
		return ruleForm{}, false, nil
	}
	list := app.DB().Select("COALESCE(" + grant.Identifier + ", '')").From("(SELECT 1) __rule").AndWhere(expr)
	if err := names.UpdateQuery(list); err != nil {
		return ruleForm{}, false, fmt.Errorf("the list rule of %q cannot be built: %w", col.Name, err)
	}
	// IN keeps a row once however many joined rows give its value.
	list.Distinct(false)
	built := list.Build()
	// A comparison with every joined row (no "?") and "@request.body.x:changed"
	// read the row through the collection's table; that list would be run for
	// each row.
	if namesTable(built.SQL(), col.Name) {
		return ruleForm{}, false, nil
	}
	list.Distinct(true).Limit(maxRuleValues + 1)
	values := list.Build()
	table := app.DB().QuoteSimpleTableName(col.Name)
	column := app.DB().QuoteSimpleColumnName(term.column)
	return ruleForm{
		ruleRead: ruleRead{
			sql:    fmt.Sprintf("SELECT %s.* FROM %s WHERE +COALESCE(%s.%s, '') IN (%s)", table, table, table, column, built.SQL()),
			params: built.Params(),
		},
		table:  table,
		values: ruleRead{sql: values.SQL(), params: values.Params()},
		column: column,
		field:  term.column,
		stem:   "rv_" + col.Name,
	}, true, nil
}

// columnShowsEveryRow is true when the reader's column rule passes for every
// row of col: every value the table's column holds is one of the rule's
// values. A value that reads only a link's key (storedKey) then reads the
// row's own column in place of a join to col, as it does for a rule that
// reads no row. Without this, a package whose every collection has a column
// rule (one value per reader, say) would join the target of every key read.
//
// The check walks the column's distinct values through an index that leads
// with the column, one seek for each value, and stops at the first value the
// list does not hold, so it costs at most one seek more than the list has
// values. A column with no such index is not checked (each step would read
// the table): the value keeps its join. A failed ask also keeps the join,
// which reads the rule in full, so the rows stay right.
func (s *stmt) columnShowsEveryRow(col *core.Collection, form ruleForm) bool {
	if !hasLeadingIndex(col, form.field) {
		return false
	}
	values, err := s.ask.values(form.values.sql, form.values.params)
	if err != nil || len(values) == 0 || len(values) > maxRuleValues {
		return false
	}
	probe, params := coverProbe(form, values, isNullable(s.app, col, form.field))
	ok, err := s.ask.passes(probe, params)
	return err == nil && ok
}

// isNullable is true when the field's column may hold NULL. A NOT NULL
// column needs no NULL check, and SQLite reads every index entry for one.
func isNullable(app core.App, col *core.Collection, field string) bool {
	f := col.Fields.GetByName(field)
	return f == nil || !strings.Contains(strings.ToUpper(f.ColumnType(app)), "NOT NULL")
}

// coverProbe is the probe of columnShowsEveryRow: 1 when no row of the table
// holds a column value outside values. __cover walks the column's distinct
// values in index order while each is listed; the walk ends at NULL (no value
// left; the step tests it first, because COALESCE reads NULL as the empty
// string, which may be listed) or at the first value not listed, which the
// outer select finds. A NULL column compares as the empty string in the rule
// (COALESCE), so on a nullable column a NULL row passes only when the empty
// string is listed. The comparisons are written as
// the rule writes them, COALESCE with no affinity, so a value passes here
// exactly when it passes the rule.
func coverProbe(form ruleForm, values []any, nullable bool) (string, dbx.Params) {
	params := make(dbx.Params, len(values))
	holders := make([]string, len(values))
	for i, v := range values {
		name := fmt.Sprintf("cv_%s_%d", strings.TrimPrefix(form.stem, "rv_"), i)
		params[name] = v
		holders[i] = "{:" + name + "}"
	}
	list := strings.Join(holders, ", ")
	t, c := form.table, form.column
	probe := fmt.Sprintf("SELECT NOT EXISTS (WITH RECURSIVE __cover(v) AS ("+
		"SELECT (SELECT min(%[1]s.%[2]s) FROM %[1]s) "+
		"UNION ALL SELECT (SELECT min(%[1]s.%[2]s) FROM %[1]s WHERE %[1]s.%[2]s > __cover.v) FROM __cover WHERE __cover.v IS NOT NULL AND COALESCE(__cover.v, '') IN (%[3]s)) "+
		"SELECT 1 FROM __cover WHERE __cover.v IS NOT NULL AND COALESCE(__cover.v, '') NOT IN (%[3]s))", t, c, list)
	if nullable {
		probe += fmt.Sprintf(" AND ('' IN (%[3]s) OR NOT EXISTS (SELECT 1 FROM %[1]s WHERE %[1]s.%[2]s IS NULL))", t, c, list)
	}
	return probe, params
}

// hasLeadingIndex is true when an index of col leads with the column field,
// covers every row (no WHERE) and orders by the column's own collation, so a
// seek for the next value reads the index.
func hasLeadingIndex(col *core.Collection, field string) bool {
	for _, raw := range col.Indexes {
		idx := dbutils.ParseIndex(raw)
		if idx.Where != "" || len(idx.Columns) == 0 {
			continue
		}
		lead := idx.Columns[0]
		if lead.Name == field && (lead.Collate == "" || strings.EqualFold(lead.Collate, "binary")) {
			return true
		}
	}
	return false
}
