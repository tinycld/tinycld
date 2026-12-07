package reports

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/dbx"
)

// stmt is one SQL statement being built: its bound parameters, the rule
// CTE of every collection it reads, and unique aliases. With a nil app it
// is dry: Validate compiles a spec on one to check it, and nothing runs.
type stmt struct {
	app    core.App
	info   *core.RequestInfo
	params dbx.Params
	rules  []string // collections, in first-use order
	ruleOf map[string]string
	// ruleReads holds each rule CTE's select in full and its params, by CTE
	// name, so a run finds the topics a rule reads (topics).
	ruleReads map[string]ruleRead
	// ask answers the rules that one answer serves (ruleForm.sent); readRows
	// sets it. Without it with writes every rule in full.
	ask ruleAsk
	n   int
	// keyReads are the rules in full of the link targets whose keys a value
	// reads from the row's own column (storedKey): the statement holds no
	// rule CTE of them, but the key a reader may read changes with the rule's
	// answer, so a run's topics name what each rule reads.
	keyReads []ruleRead
	// everyRow holds, by collection, whether the reader's list rule shows every
	// row of it (showsEveryRow).
	everyRow map[string]bool
	// folds holds, by the number of its mark (partMark), what a span of w's SQL
	// is on each part's rows of a union: "0" or "1" for a condition a part's
	// constant decides, "NULL" for a result of an if or a case that the part's
	// constant never picks, "" where the part's rows do not know it
	// (partConstantFold). partArms writes each part's select with those values.
	folds [][]string
}

// ruleRead is a rule CTE's select and its params.
type ruleRead struct {
	sql    string
	params dbx.Params
}

func newStmt(app core.App, info *core.RequestInfo) *stmt {
	return &stmt{app: app, info: info, params: dbx.Params{}, ruleOf: map[string]string{}, ruleReads: map[string]ruleRead{}, everyRow: map[string]bool{}}
}

// bind adds a value to the statement's parameters and returns its
// placeholder. Values are always bound, never written into the SQL; the one
// literal is a row limit (limitSQL).
func (s *stmt) bind(v any) string {
	name := fmt.Sprintf("rp%d", len(s.params))
	s.params[name] = v
	return "{:" + name + "}"
}

// limitSQL writes a statement's row limit as a literal, never a bound
// parameter. SQLite marks a statement whose LIMIT is bound to be prepared
// again once the value is bound (sqlite3ExprIsInteger sets its varmask), so
// a bound limit costs every run a second prepare of the whole statement, and
// of the EXPLAIN that finds its change topics. A limit is an integer bounded
// by the engine: its own caps, or a request's page size or a spec's
// maxColumns, both typed ints checked against a cap before they get here.
func limitSQL(n int64) string { return strconv.FormatInt(n, 10) }

// jsonList is a list of values as "x IN <list>" reads it: jsonSelect in
// parentheses, or "()" for an empty list, which IN reads as no values.
func jsonList(bind func(any) string, values []any) (string, error) {
	if len(values) == 0 {
		return "()", nil
	}
	sel, err := jsonSelect(bind, values)
	if err != nil {
		return "", err
	}
	return "(" + sel + ")", nil
}

// jsonSelect binds a list as one JSON array and selects it back, a row per
// value: a statement binds one parameter however long the list is and
// however often it reads it, where a placeholder per value would pass
// SQLite's 32,766 variables. "+value" drops the BLOB affinity of
// json_each's value column, so IN applies the left side's affinity to each
// value as it does in "x IN (?, ?)".
func jsonSelect(bind func(any) string, values []any) (string, error) {
	parts := make([]string, len(values))
	for i, v := range values {
		text, err := sqlJSON(v)
		if err != nil {
			return "", err
		}
		parts[i] = text
	}
	return "SELECT +value FROM json_each(" + bind("["+strings.Join(parts, ",")+"]") + ")", nil
}

// texts is a list of text values as jsonList and jsonSelect take it.
func texts(values []string) []any {
	items := make([]any, len(values))
	for i, v := range values {
		items[i] = v
	}
	return items
}

// sqlJSON writes v as JSON that SQLite reads back as the value a bound v
// holds: the same type and, for a number, the same bits. A float keeps a
// point or an exponent, so it does not read back as an integer; an
// infinity is written past a double's range, which SQLite reads as that
// infinity; NaN is null, as SQLite binds it.
func sqlJSON(v any) (string, error) {
	switch x := v.(type) {
	case nil:
		return "null", nil
	case bool:
		return strconv.FormatBool(x), nil
	case string:
		b, err := json.Marshal(x)
		return string(b), err
	case int:
		return strconv.Itoa(x), nil
	case int64:
		return strconv.FormatInt(x, 10), nil
	case float64:
		switch {
		case math.IsNaN(x):
			return "null", nil
		case math.IsInf(x, 1):
			return "9e999", nil
		case math.IsInf(x, -1):
			return "-9e999", nil
		}
		text := strconv.FormatFloat(x, 'g', -1, 64)
		if !strings.ContainsAny(text, ".e") {
			text += ".0"
		}
		return text, nil
	}
	return "", fmt.Errorf("reports: a list holds text, numbers, true, false or null, not %T", v)
}

func (s *stmt) alias(prefix string) string {
	s.n++
	return fmt.Sprintf("%s%d", prefix, s.n)
}

// unionRulePrefix marks a union source's entry in stmt.rules: "union:<key>".
// A collection name never holds a colon.
const unionRulePrefix = "union:"

// sourceRule names the rule CTE a source's rows are read from: its
// collection's, or its union's.
func (s *stmt) sourceRule(src *Source) string {
	if len(src.Parts) > 0 {
		return s.rule(unionRulePrefix + src.Key)
	}
	return s.rule(src.Collection)
}

// ruleRead is the select and params of one entry of s.rules: in full, and as
// the statement holds it (ruleForm.sent).
func (s *stmt) ruleRead(name string) (full, sent ruleRead, err error) {
	if key, union := strings.CutPrefix(name, unionRulePrefix); union {
		src := lookupRegistered(key)
		if src == nil {
			return ruleRead{}, ruleRead{}, fmt.Errorf("reports: union source %q is not registered", key)
		}
		return unionForms(s.app, src, s.info, s.ask)
	}
	col, err := s.app.FindCachedCollectionByNameOrId(name)
	if err != nil {
		return ruleRead{}, ruleRead{}, fmt.Errorf("reports: collection %q: %w", name, err)
	}
	form, err := ruleFormOf(s.app, col, s.info)
	if err != nil {
		return ruleRead{}, ruleRead{}, err
	}
	sent, err = form.sent(s.ask)
	if err != nil {
		return ruleRead{}, ruleRead{}, err
	}
	return form.ruleRead, sent, nil
}

// rule names the CTE that holds the rows the reader may list of a s.rules
// entry: a collection, or a union source (union:<source key>). Every
// reference to that collection or union reads the CTE, never the table.
func (s *stmt) rule(collection string) string {
	if name, ok := s.ruleOf[collection]; ok {
		return name
	}
	name := fmt.Sprintf("r%d", len(s.rules))
	s.ruleOf[collection] = name
	s.rules = append(s.rules, collection)
	return name
}

// with renders the rule CTEs, then the given CTEs, as one WITH clause.
func (s *stmt) with(ctes ...string) (string, error) {
	parts := make([]string, 0, len(s.rules)+len(ctes))
	for _, name := range s.rules {
		sql := "SELECT 1 AS id WHERE 0"
		if s.app != nil {
			full, sent, err := s.ruleRead(name)
			if err != nil {
				return "", err
			}
			if err := mergeParams(s.params, sent.params); err != nil {
				return "", err
			}
			sql = sent.sql
			// The rule in full, not as sent: a run's topics name what the
			// rule reads (the grant collection, the reader's user row) also
			// when the statement holds only the rule's answer.
			s.ruleReads[s.ruleOf[name]] = full
		}
		parts = append(parts, s.ruleOf[name]+" AS ("+sql+")")
	}
	parts = append(parts, ctes...)
	if len(parts) == 0 {
		return "", nil
	}
	return "WITH " + strings.Join(parts, ",\n") + "\n", nil
}

// ruleRef is a read of a rule CTE: a scope reads its collection's rule by
// FROM or JOIN, as "r<n> <alias>".
var ruleRef = regexp.MustCompile(`(?:FROM|JOIN) (r\d+) `)

// topics returns the change-signal topics of every collection a statement
// built on s reads (sql, as with rendered it): the topics of the rule CTEs it
// reads and of the rules whose answer lets a value read a link key with no
// join (keyReads), each found by explaining the rule's own select once per run
// (cache holds them by select). Every collection a statement reads is read through
// its rule CTE, so the statement is not compiled a second time for them. The
// result may name a collection SQLite's plan of the statement leaves out (a
// join no value reads): that topic only signals a change that cannot change
// the result, which costs a client one more run, never an old result; do not
// go back to explaining the whole statement to drop it. A link that only terms
// a part's constant makes false read is joined in no part's select (partArms),
// so its topic is not in the result: that cannot give an old result either,
// because the folded term is the same constant whatever the target holds.
func (s *stmt) topics(ctx context.Context, app core.App, sql string, cache map[string][]string) ([]string, error) {
	var out []string
	seen := map[string]bool{}
	reads := []ruleRead{}
	for _, m := range ruleRef.FindAllStringSubmatch(sql, -1) {
		name := m[1]
		if seen[name] {
			continue
		}
		seen[name] = true
		r, ok := s.ruleReads[name]
		if !ok {
			return nil, fmt.Errorf("reports: the statement reads %s, which it holds no rule for", name)
		}
		reads = append(reads, r)
	}
	for _, r := range append(reads, s.keyReads...) {
		key := r.sql + "\x00" + fmt.Sprint(r.params)
		topics, ok := cache[key]
		if !ok {
			var err error
			if topics, err = topicsRead(ctx, app, r.sql, r.params); err != nil {
				return nil, err
			}
			cache[key] = topics
		}
		for _, t := range topics {
			if !slices.Contains(out, t) {
				out = append(out, t)
			}
		}
	}
	slices.Sort(out)
	return out, nil
}

func q(alias, column string) string { return "[[" + alias + "." + column + "]]" }

// fieldSQL reads a field from an alias. A blank date, select or relation is
// NULL, so a blank and a hidden linked row read the same. A day is compared
// through substr(), which no index serves. Measured 2026-11
// (BenchmarkDayComparison, 30,000 lines): a bare-column form with a date index
// made `between` about 40% faster and `gte` about 20% faster, but not `lte`
// (the Balance Sheet read), so the form was not changed; see
// docs/plans/2026-11-09-report-layout-perf.md, Results.
func fieldSQL(alias string, f *Field) string {
	c := q(alias, f.Column)
	switch f.Type {
	case Date:
		return "NULLIF(substr(" + c + ", 1, 10), '')"
	case DateTime, Select, Relation:
		return "NULLIF(" + c + ", '')"
	}
	return c
}

// scope is a FROM clause and its joins: the rows of a statement, a to-many
// subquery or an exists subquery. Paths that share a prefix share a join.
type scope struct {
	s     *stmt
	src   *Source
	alias string
	joins map[string]string
	sql   []scopeJoin
	tms   []*tmSub
	// partBounds are the bounds a union scope's rows lie inside, each written
	// on partLink and partDay columns (boundedFrom).
	partBounds []string
}

// scopeJoin is one table a scope joins: its SQL and, for a LEFT JOIN of a
// to-one link on its target's id, the alias it reads the target under
// (blank for any other join). Such a join keeps every row and adds at most
// one, so a select of a part that reads nothing of the alias may leave it out
// (partArms).
type scopeJoin struct {
	sql, alias string
}

// newScope reads src's rule CTE as "FROM r<n> <alias>" (and join as
// "JOIN r<n> <alias>"): stmt.topics finds the collections a statement reads by
// that form (ruleRef). A union's rule CTE is registered (and so sent) only
// when a read of the scope uses it (from): a scope whose reads are all
// bounded reads its parts' collection rule CTEs alone (boundedFrom).
func newScope(s *stmt, src *Source) *scope {
	sc := &scope{s: s, src: src, alias: s.alias("t"), joins: map[string]string{}}
	if len(src.Parts) == 0 || legacySQL.noPartBounds {
		sc.from()
	}
	return sc
}

// from is the scope's rows read whole from its source's rule CTE: "r0 t1".
// It registers the rule CTE on first use.
func (sc *scope) from() string {
	return sc.s.sourceRule(sc.src) + " " + sc.alias
}

// join follows to-one hops from the scope's base and returns the alias of
// the last. A to-one link left-joins (inner with with: required): a linked
// row the reader cannot see leaves empty cells and keeps the row.
func (sc *scope) join(hops []hopPlan) string {
	alias := sc.alias
	for i := range hops {
		key := hopsKey(hops[:i+1])
		if next, ok := sc.joins[key]; ok {
			alias = next
			continue
		}
		h := hops[i]
		next := sc.s.alias("t")
		kind, left := "LEFT JOIN", next
		if h.required {
			kind, left = "JOIN", ""
		}
		// A union's ids are unique within each part only, so a join of one may
		// match two rows.
		if len(h.to.Parts) > 0 {
			left = ""
		}
		sc.sql = append(sc.sql, scopeJoin{alias: left, sql: fmt.Sprintf("%s %s %s ON %s = %s",
			kind, sc.s.sourceRule(h.to), next, q(next, "id"), q(alias, h.link.Field))})
		sc.joins[key] = next
		alias = next
	}
	return alias
}

// value reads a to-one path's field in this scope. A Select keeps the
// stored column it was read from (selectEq).
func (sc *scope) value(p *pathPlan) expr {
	if col := sc.storedKey(p); col != "" {
		return pathExpr("NULLIF("+col+", '')", p)
	}
	alias := sc.join(p.hops)
	e := pathExpr(fieldSQL(alias, p.field), p)
	if p.field.Type == Select {
		e.sel = storedSelect{col: q(alias, p.field.Column), sql: e.sql}
	}
	return e
}

// storedKey is the row's own link column that a path reading only the key of
// its last to-one link reads in place of the join's id, "" where the two may
// differ for this reader. The join reads NULL for a blank link and for a
// linked row the reader cannot see; the column reads NULL for a blank link
// only. So the column is read only where the reader sees every row of the
// target (showsEveryRow) and the column holds only ids of rows that exist
// (storesKeys). PocketBase keeps a relation column so: a save checks that
// every id it holds exists (RelationField.ValidateValue), the column's
// collection cannot be changed (validation_field_relation_change), and a
// delete of the target row deletes the row that links it or takes the id out
// of its column (cascadeRecordDelete, deleteRefRecords). A required hop keeps
// its JOIN, which drops a row with no visible linked row.
func (sc *scope) storedKey(p *pathPlan) string {
	n := len(p.hops)
	if legacySQL.joinLinkKeys || n == 0 || p.field == nil || p.field.Key != idField.Key || sc.s.app == nil || sc.s.ask == nil {
		return ""
	}
	h := p.hops[n-1]
	if h.required || h.mode != "" || h.link.Cardinality != ToOne || h.link.Field == "" || len(h.to.Parts) > 0 {
		return ""
	}
	target, err := sc.s.app.FindCachedCollectionByNameOrId(h.to.Collection)
	if err != nil || target.IsView() || !storesKeys(sc.s.app, h.from, h.link.Field, target) || !sc.s.showsEveryRow(target) {
		return ""
	}
	return q(sc.join(p.hops[:n-1]), h.link.Field)
}

// storesKeys is true when every row of src holds in its column for key only a
// single id of a row of target, or a blank: a base collection's single
// relation to target. A union's part that does not map the key reads a typed
// NULL (unionBlank); a part that sets it to a constant may hold any value.
func storesKeys(app core.App, src *Source, key string, target *core.Collection) bool {
	stores := func(collection, column string) bool {
		col, err := app.FindCachedCollectionByNameOrId(collection)
		if err != nil || col.IsView() {
			return false
		}
		rel, ok := col.Fields.GetByName(column).(*core.RelationField)
		return ok && !rel.IsMultiple() && rel.CollectionId == target.Id
	}
	if len(src.Parts) == 0 {
		return stores(src.Collection, key)
	}
	for _, part := range src.Parts {
		if column, mapped := part.Columns[key]; mapped {
			if !stores(part.Collection, column) {
				return false
			}
			continue
		}
		if _, constant := part.Values[key]; constant {
			return false
		}
	}
	return true
}

// showsEveryRow is true when the reader's list rule of col passes for every
// row: an empty rule, or a rule one answer serves whose answer for this reader
// is yes (ruleForm.probe for a rule that joins, ruleForm.answer for one that
// joins nothing), or a column rule whose values hold every value of the
// table's column (columnShowsEveryRow). Any other rule that reads the row, a
// failed answer and a rule that cannot be built are false: the value keeps
// its join, which reads the rule as before. For a probe rule, an ask that fails here is not kept in the
// run's answers (askRules), so with() asks the probe again for the join's rule
// CTE and the statement comes back with that error. An answer rule's CTE
// keeps the rule in full and sent never asks it, so its join reads the rule
// as before and the rows are right. The rule in full joins the
// statement's topics.
func (s *stmt) showsEveryRow(col *core.Collection) bool {
	if every, asked := s.everyRow[col.Name]; asked {
		return every
	}
	every := false
	if col.ListRule != nil {
		form, err := ruleFormOf(s.app, col, s.info)
		switch {
		case err != nil:
		case *col.ListRule == "":
			every = true
		case form.probe != "":
			ok, err := s.ask.passes(form.probe, form.params)
			every = err == nil && ok
		case form.answer.sql != "":
			ok, err := s.ask.passes(form.answer.sql, form.answer.params)
			every = err == nil && ok
		case form.values.sql != "":
			every = s.columnShowsEveryRow(col, form)
		}
		if every {
			s.keyReads = append(s.keyReads, form.ruleRead)
		}
	}
	s.everyRow[col.Name] = every
	return every
}

// sql renders the FROM clause, its joins and its to-many subqueries.
func (sc *scope) render() string {
	parts := []string{"FROM " + sc.boundedFrom()}
	for _, j := range sc.sql {
		parts = append(parts, j.sql)
	}
	for _, tm := range sc.tms {
		parts = append(parts, tm.render())
	}
	return strings.Join(parts, "\n")
}

// partLink and partDay are the aliases a part bound names a union source's
// key under before the part is known: a to-one link's column, and a Date
// field's. partWhere puts each part's own column in their place.
const (
	partLink = "__partlink"
	partDay  = "__partday"
)

var partColRef = regexp.MustCompile(`\[\[__part(link|day)\.([A-Za-z0-9_]+)\]\]`)

// boundedFrom is the scope's FROM. A union scope with part bounds reads its
// own union in place of the union's rule CTE: each part is read from its
// collection's rule CTE with the bounds it can hold in its WHERE, on the
// part's own columns. SQLite moves no condition on the union's rows into its
// parts, so a bound outside the union reads every row of every part; inside a
// part, an index of the part's table serves it. The rows are the rule CTE's
// rows inside the bounds: the columns and the list rules are the same.
func (sc *scope) boundedFrom() string {
	if len(sc.partBounds) == 0 || len(sc.src.Parts) == 0 || sc.s.app == nil || legacySQL.noPartBounds {
		return sc.from()
	}
	wheres := make([]string, len(sc.src.Parts))
	bounded := false
	for i, part := range sc.src.Parts {
		wheres[i] = partWhere(sc.s.app, part, sc.partBounds)
		bounded = bounded || wheres[i] != ""
	}
	if !bounded {
		return sc.from()
	}
	keys := sc.src.unionKeys()
	selects := make([]string, len(sc.src.Parts))
	for i, part := range sc.src.Parts {
		selects[i] = "SELECT " + unionPartCols(sc.s.app, sc.src, i, keys, sc.s.params) + " FROM " + sc.s.rule(part.Collection) + " p"
		if wheres[i] != "" {
			selects[i] += " WHERE " + wheres[i]
		}
	}
	return "(" + strings.Join(selects, "\nUNION ALL\n") + ") " + sc.alias
}

// partWhere is the bounds one part of a union holds, joined with AND: each
// bound whose every key the part maps to a column its collection stores (a
// single relation for a link, text or a PocketBase date for a day; never a
// view's column, which may hold NULL). A part that cannot hold a bound reads
// its rows without it: the rows stay right, only slower.
func partWhere(app core.App, part SourcePart, bounds []string) string {
	col, err := app.FindCachedCollectionByNameOrId(part.Collection)
	if err != nil || col.IsView() {
		return ""
	}
	var held []string
	for _, bound := range bounds {
		ok := true
		sql := partColRef.ReplaceAllStringFunc(bound, func(ref string) string {
			m := partColRef.FindStringSubmatch(ref)
			kinds := []string{core.FieldTypeRelation}
			if m[1] == "day" {
				kinds = []string{core.FieldTypeText, core.FieldTypeDate, core.FieldTypeAutodate}
			}
			field := col.Fields.GetByName(part.Columns[m[2]])
			if field == nil || !slices.Contains(kinds, field.Type()) {
				ok = false
				return ref
			}
			// A multi-select relation holds a JSON array, never an id.
			if rel, isRel := field.(*core.RelationField); isRel && rel.IsMultiple() {
				ok = false
				return ref
			}
			return q("p", field.GetName())
		})
		if ok {
			held = append(held, sql)
		}
	}
	return strings.Join(held, " AND ")
}

// tmSub is one to-many path totalled per parent row: a subquery grouped by
// the back relation, joined onto the parent. Every column that totals the
// same to-many path reads one subquery.
type tmSub struct {
	key      string
	parent   string // the parent row's alias in the outer scope
	required bool
	alias    string
	child    *scope
	back     string
	values   []string
}

// total adds a per-parent aggregate to the subquery of a column's to-many
// path and returns the SQL that reads it on the parent row.
func (sc *scope) total(p *pathPlan, at int, op Aggregate, scale int) string {
	prefix := p.hops[:at+1]
	key := hopsKey(prefix)
	i := slices.IndexFunc(sc.tms, func(t *tmSub) bool { return t.key == key })
	if i < 0 {
		h := prefix[at]
		tm := &tmSub{
			key: key, parent: sc.join(prefix[:at]), required: h.required,
			alias: sc.s.alias("m"), child: newScope(sc.s, h.to), back: h.link.BackField,
		}
		sc.tms = append(sc.tms, tm)
		i = len(sc.tms) - 1
	}
	tm := sc.tms[i]
	value := tm.child.value(&pathPlan{hops: p.hops[at+1:], field: p.field})
	name := fmt.Sprintf("v%d", len(tm.values))
	tm.values = append(tm.values, aggregateSQL(op, value.sql, scale)+" AS "+name)
	return q(tm.alias, name)
}

// parentID is the parent row's id the subquery of a to-many path joins on;
// group rows total a to-many column once per parent.
func (sc *scope) parentID(p *pathPlan, at int) string {
	return q(sc.join(p.hops[:at]), "id")
}

func (tm *tmSub) render() string {
	kind := "LEFT JOIN"
	if tm.required {
		kind = "JOIN"
	}
	back := q(tm.child.alias, tm.back)
	return fmt.Sprintf("%s (SELECT %s AS pk, %s\n%s\nGROUP BY %s) %s ON %s = %s",
		kind, back, strings.Join(tm.values, ", "), tm.child.render(), back, tm.alias, q(tm.alias, "pk"), q(tm.parent, "id"))
}

// exists compiles exists over a link path from the scope's base (after
// prefix): to-one hops join in this scope, and the first to-many hop opens a
// semi-join, so a match never multiplies the row.
func (sc *scope) exists(prefix []hopPlan, link *pathPlan, where *Node, mk func(*scope, []hopPlan) fctx, at string) (expr, error) {
	hops := append(slices.Clone(prefix), link.hops...)
	i := slices.IndexFunc(hops, func(h hopPlan) bool { return h.link.Cardinality == ToMany })
	if i < 0 {
		cond := q(sc.join(hops), "id") + " IS NOT NULL"
		if where != nil {
			w, err := compileWhere(mk(sc, hops), where, at)
			if err != nil {
				return expr{}, err
			}
			// A where on unset params filters nothing, so the exists does
			// not either: in a filter it matches every row, as notExists does.
			if w.unset {
				return unsetCondition, nil
			}
			// A blank where field makes the condition NULL, which NOT would
			// keep NULL: exists is 0 or 1, like SQL EXISTS.
			cond += " AND COALESCE(" + w.sql + ", 0)"
		}
		return expr{sql: "(" + cond + ")", typ: Bool}, nil
	}
	parent := sc.join(hops[:i])
	child := newScope(sc.s, hops[i].to)
	rest := &pathPlan{hops: hops[i+1:]}
	inner, err := child.exists(nil, rest, where, mk, at)
	if err != nil || inner.unset {
		return inner, err
	}
	return expr{sql: fmt.Sprintf("EXISTS (SELECT 1\n%s\nWHERE %s = %s AND %s)",
		child.render(), q(child.alias, hops[i].link.BackField), q(parent, "id"), inner.sql), typ: Bool}, nil
}

func compileWhere(c fctx, where *Node, at string) (expr, error) {
	e, err := compileFormula(c, where, at+".where")
	if err != nil {
		return expr{}, err
	}
	if e.typ != Bool {
		return expr{}, invalid(at+".where", "where is a condition")
	}
	return e, nil
}

// scanRows reads every row as column name to value, keeping SQLite's types
// (int64, float64, string, nil). It closes rows.
func scanRows(rows *dbx.Rows) ([]map[string]any, error) {
	defer rows.Close()
	names, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	var out []map[string]any
	for rows.Next() {
		values := make([]any, len(names))
		ptrs := make([]any, len(names))
		for i := range values {
			ptrs[i] = &values[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		row := make(map[string]any, len(names))
		for i, name := range names {
			if b, ok := values[i].([]byte); ok {
				values[i] = string(b)
			}
			row[name] = values[i]
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
