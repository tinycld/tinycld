package reports

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// expr is one compiled formula node: its SQL and what the compiler knows
// about it.
type expr struct {
	sql string
	// typ is the value's type; "" is a NULL literal, which fits any type.
	typ FieldType
	// lo and hi hold a dateRange param's bounds; sql is empty for it.
	rng    bool
	lo, hi string
	// all is a date range with no bounds (All dates): between it holds for
	// every row.
	all bool
	// list is a list of values for in: sql is "(?, ?, …)".
	list bool
	// unset is a param with no value: in a filter, a condition on it
	// matches every row.
	unset bool
	agg   bool // contains an aggregate
	win   bool // contains a window function
	// cur is where a money value's currency comes from.
	cur currency
	// target is the source a relation value points at, nil for any other
	// value. A group by such a value is a record group.
	target *Source
	// col is the column a {col} leaf reads, whose label field shows the
	// record a relation value points at.
	col string
	// options are a select value's options: a label or a text operator shows
	// a stored value by its option's label.
	options []Option
	// sel is the stored column a Select field's value was read from; eq
	// with a text literal tests that column too (selectEq).
	sel storedSelect
	// shown is how a value that mixes a select's values with other text is
	// shown (each select value by its option's label); sql keeps the stored
	// values, which conditions compare. "" for any other value.
	shown string
	// text is a text literal's value.
	text *string
	// listed are the values of a list that holds texts only (a literal list
	// or a multiple choice param); in tests a Select's stored column against
	// them too (selectIn). nil for any other value.
	listed []string
	// mixed is SQL that is true where a sum lookup in the value met amounts
	// in two currencies (R3), "" when none can.
	mixed string
	// unguarded is a lookup's value before its mixed check (expr.guarded):
	// sql is blank where mixed holds, else unguarded. "" for any other value.
	unguarded string
	// condMixed is, on a condition, SQL that is true where a sum lookup the
	// condition reads met amounts in two currencies: the condition is
	// unknown there rather than blank, and the run names it in its
	// mixedCurrency notice. "" when none can.
	condMixed string
	// link is, in a lookup's where, the stored relation column a path that
	// ends at a to-one link follows to read sql; eq bounds that column too.
	link storedLink
	// day is, in a lookup's where, the stored column a Date field of the
	// looked-up row itself is read from; a comparison of it with a day bounds
	// that column too (lookupDayBound).
	day storedDay
	// bound is, on a condition in a lookup's where, bounds on stored columns of
	// the looked-up row that hold on every row the condition holds for. Only
	// and passes it up (a row an and holds for passes each of its terms), and
	// only lookupIn reads it, on the where itself. "" for any other value.
	bound string
	// bounds is an and's bound term by term (nested ands flattened); bound is
	// their join. A union part holds each term it stores (partWhere), so a
	// part that cannot hold one term still holds the others. nil on a single
	// term, whose one bound is bound.
	bounds []string
	// scan is a sum lookup's value, mixed check and currency as one select
	// over the looked-up rows (columns u, m, c), for a context that computes
	// the lookup once in a CTE (layoutCtx.lookup). "" for any other value.
	scan string
	// zoned is a day of the reader's zone (a date or asOf param, a range's
	// bound, or a day typed in a condition); zonedFrom and zonedTo are a date
	// range's first and last day. A comparison or a between of a date-time
	// with them compares the instants of those local days (R1). All nil for a
	// UTC reader, whose SQL stays as it was.
	zoned, zonedFrom, zonedTo *zonedDay
}

// boundTerms is e's bound term by term: an and's terms, or e's one bound.
func (e expr) boundTerms() []string {
	if len(e.bounds) > 0 {
		return e.bounds
	}
	if e.bound != "" {
		return []string{e.bound}
	}
	return nil
}

// storedLink is the stored relation column (col) a link path reads its
// value (sql) through, in the lookup scope sc; a copy of the expr whose sql
// changed no longer reads through it. eqs collects the bounds eq writes on
// col for the lookup the where belongs to (linkEq), nil when it keeps none.
type storedLink struct {
	col, sql string
	sc       *scope
	eqs      *[]linkEq
	// part is the link's column of a union source, under partLink: no one
	// stored column, so eq bounds each part of the union instead (partLinkBound).
	part string
}

// storedDay is the stored column (col) a Date field of a lookup's own row is
// read from as sql; a copy of the expr whose sql changed no longer reads it.
type storedDay struct{ col, sql string }

// currency is where a money value's currency comes from: a currency key of w
// (the ck<n> that holds each row's currency), a source's fixed currency, or a
// subquery that reads the currency where the value is read (sql: a record's or
// a looked-up row's own currency). id names a carried currency for combining:
// two values combine only when their currencies come from the same place (R3).
// A carried currency read inside a total is a currency key that keeps its id,
// so it still combines with the same value read outside one. The zero value is
// a value that is not money, or a section subtotal, which a layout reads in one
// currency at a time. param is an amount param's own currency code (R29): it
// holds against another amount only where that amount's currency is the same
// (currencyGuard).
type currency struct {
	key   string
	fixed *Source
	sql   string
	id    string
	param string
	// field names the source field a carried currency is read from,
	// "<source key>.<currency field key>" (R24): two amounts whose currencies
	// come from one field combine, wherever each is read (the base row, a
	// looked-up row, a total), and fieldGuard checks their codes on each row.
	// "" for a fixed currency, a record's, a param's and a section subtotal.
	field string
}

func (a currency) none() bool { return a.key == "" && a.fixed == nil && a.sql == "" && a.param == "" }

// same is true for one currency source: one currency field (R24), or one
// read of it (sameRead).
func (a currency) same(b currency) bool {
	if a.field != "" && a.field == b.field {
		return true
	}
	return a.sameRead(b)
}

// sameRead is true for one read of a currency: one carried value, a key
// equals itself, a fixed currency the same source's.
func (a currency) sameRead(b currency) bool {
	switch {
	case a.id != "" && a.id == b.id:
		return true
	case a.key != "" || b.key != "":
		return a.key == b.key
	case a.fixed != nil || b.fixed != nil:
		return a.fixed != nil && b.fixed != nil && a.fixed.Key == b.fixed.Key
	}
	return a.id == b.id
}

// withCurrency gives a money value its currency; any other value has none.
func withCurrency(e expr, cur currency) expr {
	if e.typ == Money {
		e.cur = cur
	}
	return e
}

// combined is the currency of an amount made of values: refused when two of
// them have different currencies, which would add EUR to USD cents. An amount
// param's currency is known only when the report runs, so it is not refused
// here: currencyGuard blanks the amount where it differs. It is the amount's
// currency only when no other value has one.
func combined(values []expr, at string) (currency, error) {
	var out, param currency
	for _, v := range values {
		switch {
		case v.cur.param != "":
			if param.none() {
				param = v.cur
			}
			continue
		case v.cur.none():
			continue
		}
		if !out.none() && !out.same(v.cur) {
			return currency{}, invalid(at, "amounts in different currencies cannot be combined")
		}
		out = v.cur
	}
	if out.none() {
		return param, nil
	}
	return out, nil
}

// currencyGuard is the operation e (op) on values under the money rules: it
// holds where every amount among them is in one currency. An amount param's
// currency is known only when the report runs (R29), and a comparison or a
// ratio does not combine (combined refuses other amounts in two currencies
// only for an amount), so the currencies are checked on each row. Where they
// are known and differ, a comparison compares the amount AND the currency (ne
// is true, every other comparison false) and anything else is blank: mixed is
// true there, so a sum over it is blank too and the run names it (R3). A
// missing currency (an empty link, a record outside its group) is not a
// second currency: the value is as within one. sql is e's unchanged and mixed
// "" when the values are in one currency source, or when neither a param with
// a currency, a comparison nor a ratio is among them; a comparison has no
// mixed.
func currencyGuard(c fctx, op string, values []expr, sql string) (string, string) {
	var curs []currency
	param := false
	for _, v := range values {
		if v.cur.none() || slices.ContainsFunc(curs, v.cur.sameRead) {
			continue
		}
		curs = append(curs, v.cur)
		param = param || v.cur.param != ""
	}
	if len(curs) < 2 || !(param || conditionOps[op] || op == "div") {
		return sql, ""
	}
	codes := make([]string, len(curs))
	for i, cur := range curs {
		codes[i] = c.currencySQL(cur)
	}
	if !conditionOps[op] {
		var differ []string
		for i, a := range codes {
			for _, b := range codes[i+1:] {
				differ = append(differ, fmt.Sprintf("(%s IS NOT NULL AND %s IS NOT NULL AND %s <> %s)", a, b, a, b))
			}
		}
		mixed := "(" + strings.Join(differ, " OR ") + ")"
		return "(CASE WHEN " + mixed + " THEN NULL ELSE " + sql + " END)", mixed
	}
	same := make([]string, 0, len(codes)-1)
	for _, code := range codes[1:] {
		same = append(same, codes[0]+" IS "+code)
	}
	one := strings.Join(same, " AND ")
	known := make([]string, len(codes))
	for i, code := range codes {
		known[i] = code + " IS NOT NULL"
	}
	apart := "0"
	if op == "ne" {
		apart = "1"
	}
	return fmt.Sprintf("(CASE WHEN %s AND NOT (%s) THEN %s ELSE %s END)", strings.Join(known, " AND "), one, apart, sql), ""
}

// fieldGuard is an amount e made of values whose currencies are read from
// one currency field in two or more places (a looked-up row's and the base
// row's, say: R24). Where two of their codes are known and differ, e is
// blank and mixed is true, which the run names in a mixedCurrency notice
// (R3). Its currency is the first known code, so a lookup that matched
// nothing takes the row's. e is unchanged with one read or none.
func fieldGuard(c fctx, e expr, values []expr) expr {
	var reads []currency
	for _, v := range values {
		if v.cur.field == "" || v.cur.field != e.cur.field || slices.ContainsFunc(reads, v.cur.sameRead) {
			continue
		}
		reads = append(reads, v.cur)
	}
	if len(reads) < 2 {
		return e
	}
	codes := make([]string, len(reads))
	for i, cur := range reads {
		codes[i] = c.currencySQL(cur)
	}
	var differ []string
	for i, a := range codes {
		for _, b := range codes[i+1:] {
			differ = append(differ, fmt.Sprintf("(%s IS NOT NULL AND %s IS NOT NULL AND %s <> %s)", a, b, a, b))
		}
	}
	mixed := "(" + strings.Join(differ, " OR ") + ")"
	e.sql = "(CASE WHEN " + mixed + " THEN NULL ELSE " + e.sql + " END)"
	e.mixed = orSQL(e.mixed, mixed)
	// The id makes two different guarded amounts two reads (sameRead), so
	// combining them is guarded again.
	cur := "COALESCE(" + strings.Join(codes, ", ") + ")"
	e.cur = currency{sql: cur, id: "any:" + cur, field: e.cur.field}
	return e
}

// currencyCode is the SQL of a money value's currency code where c compiles,
// with key the SQL of a currency key there: a fixed currency's code for comp's
// reader ("" when dry), a carried currency's subquery, an amount param's own
// code.
func currencyCode(c fctx, comp *compiler, cur currency, key func(string) string) string {
	switch {
	case cur.key != "":
		return key(cur.key)
	case cur.fixed != nil:
		return c.bind(comp.fixedCurrency(cur.fixed))
	case cur.sql != "":
		return cur.sql
	case cur.param != "":
		return c.bind(cur.param)
	}
	return "NULL"
}

// fctx says what a formula's leaves and context-bound operators mean where
// the formula is compiled: a filter over joined rows, a detail row, a group
// row, a layout row, or the formula-table harness.
type fctx interface {
	col(id, at string) (expr, error)
	path(p Path, at string) (expr, error)
	param(id, at string) (expr, error)
	subtotal(id, at string) (expr, error)
	aggregate(op Aggregate, arg *Node, scale int, at string) (expr, error)
	window(op string, arg *Node, scale int, at string) (expr, error)
	exists(n *Node, at string) (expr, error)
	// lookup compiles a lookup node: a value from another source's rows.
	lookup(n *Node, at string) (expr, error)
	// record compiles a record leaf: path read from the linked record of
	// the group named group.
	record(group string, p Path, at string) (expr, error)
	// outerPath compiles an outer leaf: a path on the report's row, read
	// from inside a lookup.
	outerPath(p Path, at string) (expr, error)
	// bind adds a value to the statement's parameters and returns its
	// placeholder.
	bind(v any) string
	// fiscalStart is the SQL of the base source's fiscal start month.
	fiscalStart() string
	// readerDay is day (YYYY-MM-DD) in the reader's zone, nil for a UTC
	// reader (R1).
	readerDay(day string) *zonedDay
	// filter is true while compiling a filter.
	filter() bool
	// label is a relation value read as text: the label of the record it
	// points at, empty text for a blank link or a record the reader cannot
	// see.
	label(e expr) string
	// currencySQL is the SQL of a money value's currency code on the row
	// being compiled (currencyCode).
	currencySQL(cur currency) string
}

// aggregate and window receive the operator node's path; the value they
// total is at path + ".args.0".

// Formula limits: a tree deeper or larger than these is refused before it
// reaches SQLite.
const (
	maxFormulaDepth = 32
	maxFormulaNodes = 1000
)

func compileFormula(c fctx, n *Node, at string) (expr, error) {
	count := 0
	e, err := compileNode(c, n, at, 0, &count)
	if err == nil && e.mixed != "" && n.Op != "lookup" {
		// A sum lookup that met two currencies has no value, and an operator
		// over it (coalesce, if) must not give it one (R3). A condition
		// carries no mixed (mixedOver).
		e.sql = fmt.Sprintf("(CASE WHEN %s THEN NULL ELSE %s END)", e.mixed, e.sql)
	}
	return e, err
}

// countedArg is what a count counts. A count is a number, never blank for
// currencies: a row whose sum lookup met two currencies has a total, only
// not one to show, so the count counts it.
func countedArg(op Aggregate, e expr) expr {
	blank := e.blankFor()
	if op != Count || blank == "" {
		return e
	}
	e.sql = fmt.Sprintf("(CASE WHEN %s THEN 1 ELSE %s END)", blank, e.sql)
	e.mixed, e.condMixed = "", ""
	return e
}

func compileNode(c fctx, n *Node, at string, depth int, count *int) (expr, error) {
	if n == nil {
		return expr{}, invalid(at, "a formula node is missing")
	}
	*count++
	if depth > maxFormulaDepth || *count > maxFormulaNodes {
		return expr{}, invalid(at, fmt.Sprintf("a formula has at most %d levels and %d nodes", maxFormulaDepth, maxFormulaNodes))
	}
	if n.writeIn {
		return expr{sql: "NULL", typ: Number}, nil
	}
	if t, ok := c.(leafTracker); ok {
		t.compiled(n)
	}
	if n.Op == "lookup" {
		return c.lookup(n, at)
	}
	if n.Source != "" || n.Pick != "" {
		return expr{}, invalid(at, "only lookup takes a source and a pick")
	}
	if n.Bound != "" && n.Param == "" {
		return expr{}, invalid(at, "bound goes with a param")
	}
	if n.Subtotal != "" && n.Op != "" && n.Op != "percentOfSection" {
		return expr{}, invalid(at, "only percentOfSection takes a subtotal beside its op")
	}
	if kinds := nodeKinds(n); kinds != 1 {
		return expr{}, invalid(at, errNodeKind)
	}
	switch {
	case n.GroupKey != "" || n.PivotBound != "":
		return compileDrillLeaf(c, n, at)
	case n.Record != "":
		return c.record(n.Record, n.Path, at)
	case n.Col != "":
		e, err := c.col(n.Col, at)
		e.col = n.Col
		return e, err
	case n.Outer != nil:
		return c.outerPath(n.Outer, at)
	case n.Path != nil:
		return c.path(n.Path, at+".path")
	case n.Param != "":
		e, err := c.param(n.Param, at)
		if err != nil || n.Bound == "" {
			return e, err
		}
		return rangeBound(e, n.Bound, at)
	case n.Subtotal != "" && n.Op == "":
		return c.subtotal(n.Subtotal, at)
	case n.Value != nil:
		return literal(c, n.Value, at)
	}
	if n.Link != nil || n.Where != nil {
		if n.Op != "exists" && n.Op != "notExists" {
			return expr{}, invalid(at, "only exists and notExists take a link and a where")
		}
	}
	switch n.Op {
	case "exists", "notExists":
		e, err := c.exists(n, at)
		if err != nil || n.Op == "exists" || e.unset {
			return e, err
		}
		e.sql = "(NOT " + e.sql + ")"
		return e, nil
	case "sum", "count", "countDistinct", "avg":
		return aggregateNode(c, Aggregate(n.Op), n, at)
	case "min", "max":
		if len(n.Args) == 1 {
			return aggregateNode(c, Aggregate(n.Op), n, at)
		}
	case "runningSum", "percentOfParent", "percentOfTotal", "percentOfSection":
		if len(n.Args) != 1 {
			return expr{}, invalid(at, n.Op+" takes one value")
		}
		scale := 0
		if n.Op != "runningSum" {
			s, err := needScale(n, at)
			if err != nil {
				return expr{}, err
			}
			scale = s
		}
		e, err := c.window(n.Op, n.Args[0], scale, at)
		e.win = true
		return e, err
	}
	if e, pushed := pushPartFold(c, n, at, depth, count); pushed {
		return e, nil
	}
	args := make([]expr, len(n.Args))
	for i, a := range n.Args {
		e, err := compileNode(c, a, fmt.Sprintf("%s.args.%d", at, i), depth+1, count)
		if err != nil {
			return expr{}, err
		}
		args[i] = e
	}
	e, err := operator(c, n, args, at)
	if err != nil {
		return expr{}, err
	}
	for _, a := range args {
		e.agg = e.agg || a.agg
		e.win = e.win || a.win
	}
	return mixedOver(e, args), nil
}

// mixedOver gives e, an operator over args, the mixed checks of its
// arguments. A condition is unknown (NULL) where a value it reads directly
// met two currencies, even through a coalesce or an if that would give that
// value one; it carries no mixed, so an and, an or or a not over it decides
// by three-valued logic, and a filter, a having or a fill keeps a row another
// term holds for. Its condMixed says where it was unknown. Any other value
// over a condition that was unknown has no value there (R3).
func mixedOver(e expr, args []expr) expr {
	direct, conds := "", ""
	for _, a := range args {
		direct = orSQL(direct, a.mixed)
		conds = orSQL(conds, a.condMixed)
	}
	if e.typ != Bool {
		e.mixed = orSQL(orSQL(e.mixed, direct), conds)
		return e
	}
	if direct != "" {
		e.sql = fmt.Sprintf("(CASE WHEN %s THEN NULL ELSE %s END)", direct, e.sql)
	}
	e.mixed, e.condMixed = "", orSQL(conds, direct)
	return e
}

// blankFor is SQL that is true where e has no value because a sum lookup it
// reads met amounts in two currencies (R3), "" when it cannot be: where it
// is mixed, or where it is a condition that was unknown for that reason and
// no other term decided it. Every helper that names a blank cell in the
// mixedCurrency notice is built from it.
func (e expr) blankFor() string {
	if e.condMixed == "" {
		return e.mixed
	}
	return orSQL(e.mixed, fmt.Sprintf("(%s AND (%s) IS NULL)", e.condMixed, e.sql))
}

// withoutValue is e with no value on any row, and so never blank for
// currencies.
func (e expr) withoutValue() expr {
	e.sql, e.mixed, e.condMixed = "NULL", "", ""
	return e
}

// leafTracker is a context told of every node compiled in it, before the
// node compiles (lookupCtx.compiled).
type leafTracker interface {
	compiled(n *Node)
}

// errNodeKind refuses a node that is not exactly one kind of node.
const errNodeKind = "a formula node is one of op, col, path, outer, param, value, subtotal, record, groupKey or pivotBound"

func nodeKinds(n *Node) int {
	kinds := 0
	// A record leaf's path is part of it. (A lookup, whose value is a
	// formula, is compiled before nodes are counted.)
	path := n.Path != nil && n.Record == ""
	for _, set := range []bool{n.Op != "", n.Col != "", path, n.Outer != nil, n.Param != "", n.Value != nil, n.Subtotal != "" && n.Op == "", n.Record != "", n.GroupKey != "", n.PivotBound != ""} {
		if set {
			kinds++
		}
	}
	return kinds
}

func aggregateNode(c fctx, op Aggregate, n *Node, at string) (expr, error) {
	if len(n.Args) != 1 {
		return expr{}, invalid(at, string(op)+" takes one value")
	}
	scale := 0
	if op == Avg {
		s, err := needScale(n, at)
		if err != nil {
			return expr{}, err
		}
		scale = s
	}
	e, err := c.aggregate(op, n.Args[0], scale, at)
	e.agg = true
	return e, err
}

func needScale(n *Node, at string) (int, error) {
	if n.Scale == nil || *n.Scale < 0 || *n.Scale > MaxScale {
		return 0, invalid(at+".scale", fmt.Sprintf("%s needs a scale from 0 to %d", n.Op, MaxScale))
	}
	return *n.Scale, nil
}

// literal binds a {value}. A whole number binds as an integer, so money
// arithmetic stays exact.
func literal(c fctx, raw json.RawMessage, at string) (expr, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return expr{}, invalid(at, "a value is not valid JSON")
	}
	switch x := v.(type) {
	case nil:
		return expr{sql: "NULL"}, nil
	case bool:
		return expr{sql: c.bind(x), typ: Bool}, nil
	case string:
		// A day typed in a condition is a day of the reader's zone, as a
		// date param is (R1, Q3); it stays text for every other use.
		var zoned *zonedDay
		if isDay(x) {
			zoned = c.readerDay(x)
		}
		return expr{sql: c.bind(x), typ: Text, text: &x, zoned: zoned}, nil
	case json.Number:
		return expr{sql: c.bind(numberValue(x)), typ: Number}, nil
	case []any:
		values := make([]any, 0, len(x))
		var typ FieldType
		var listed []string
		for _, item := range x {
			switch y := item.(type) {
			case string:
				values = append(values, y)
				listed = append(listed, y)
				typ = Text
			case json.Number:
				values = append(values, numberValue(y))
				typ = Number
			default:
				return expr{}, invalid(at, "a value list holds text or numbers")
			}
		}
		list, err := jsonList(c.bind, values)
		if err != nil {
			return expr{}, err
		}
		if len(listed) != len(values) {
			listed = nil
		}
		return expr{sql: list, typ: typ, list: true, listed: listed}, nil
	}
	return expr{}, invalid(at, "a value is text, a number, true, false, null or a list")
}

func numberValue(n json.Number) any {
	if i, err := strconv.ParseInt(string(n), 10, 64); err == nil {
		return i
	}
	f, _ := n.Float64()
	return f
}

func isNumeric(t FieldType) bool {
	return t == Number || t == Money || t == Percent || t == Bool || t == ""
}

func isDateLike(t FieldType) bool {
	return t == Date || t == DateTime || t == Text || t == ""
}

// num coalesces an arithmetic operand: a blank counts as zero, as in the
// forms engine.
func num(e expr) string { return "COALESCE(" + e.sql + ", 0)" }

// orSQL joins two conditions with OR; an empty one is no condition.
func orSQL(a, b string) string {
	switch {
	case a == "":
		return b
	case b == "":
		return a
	}
	return "(" + a + " OR " + b + ")"
}

// unsetCondition is a filter condition on an unset param: it matches every
// row, and an and, or or not over it leaves it out.
var unsetCondition = expr{sql: "1", typ: Bool, unset: true}

// operator compiles an operator node. Amounts in different currencies are
// refused. In a filter, a condition on an unset param becomes
// unsetCondition, after its arguments are checked as they are for a set
// one, so Validate refuses what a run would.
func operator(c fctx, n *Node, args []expr, at string) (expr, error) {
	e, err := operatorExpr(c, n, partBranches(c, n, args), at)
	if err != nil {
		return expr{}, err
	}
	// An amount takes its operands' currency. Only amounts carry one, so a
	// condition or a count among the operands adds none.
	if e.typ == Money {
		if e.cur, err = combined(args, at); err != nil {
			return expr{}, err
		}
		e = fieldGuard(c, e, args)
	}
	// Amounts are compared, divided, and combined with an amount param only
	// in one currency (R29): a USD budget never compares with EUR cents.
	var mixed string
	e.sql, mixed = currencyGuard(c, n.Op, args, e.sql)
	e.mixed = orSQL(e.mixed, mixed)
	if c.filter() && conditionOps[n.Op] && slices.ContainsFunc(args, func(a expr) bool { return a.unset }) {
		return unsetCondition, nil
	}
	return partConstantFold(c, n, e), nil
}

// asText is a value a text operator reads: a relation as the label of the
// record it points at, never its id, and a select as its option's label.
func asText(c fctx, a expr) string {
	if a.target != nil && a.sql != "NULL" {
		return c.label(a)
	}
	return showSQL(c.bind, a)
}

// showSQL is a value as a label, a text operator or a cell shows it: a
// select's stored value as its option's label, a value that mixes selects
// with other text by its shown form, any other value as it is.
func showSQL(bind func(any) string, e expr) string {
	if e.shown != "" {
		return e.shown
	}
	return optionLabelSQL(bind, e.options, e.sql)
}

// asShown is a value as a label shows it: a select's (or a mix's) as text.
func asShown(bind func(any) string, e expr) expr {
	if e.shown == "" && len(e.options) == 0 {
		return e
	}
	e.sql, e.typ, e.options, e.shown = showSQL(bind, e), Text, nil, ""
	return e
}

// selectResults reads the results of an if, a case or a coalesce: the options
// of results that are all one select's values (or blanks, or a text literal
// that is one of its stored values), which the result keeps; or mixed when
// they mix a select's values with other options or other text, so the result
// is text shown by each result's own shown form (showSQL).
func selectResults(results []expr) (options []Option, mixed bool) {
	for _, r := range results {
		switch {
		case len(r.options) == 0:
		case options == nil:
			options = r.options
		case !slices.Equal(options, r.options):
			mixed = true
		}
	}
	for _, r := range results {
		switch {
		case r.typ == "" || len(r.options) > 0:
		case r.shown != "":
			mixed = true
		case options == nil:
		case r.text != nil && slices.ContainsFunc(options, func(o Option) bool { return o.Value == *r.text }):
		default:
			mixed = true
		}
	}
	if mixed {
		return nil, true
	}
	return options, false
}

// sqlOf is a value's stored form, as conditions compare it.
func sqlOf(e expr) string { return e.sql }

// cellSQL is a value as its cell holds it: a mix of a select's values and
// other text as shown; a select's stored value, which the column's options
// show; any other value as it is.
func cellSQL(e expr) string {
	if e.shown != "" {
		return e.shown
	}
	return e.sql
}

// withResults gives the result of an if, a case or a coalesce the options
// its results share, or, when they mix, its shown form (render over each
// result's shown form) and the type text.
func withResults(out expr, bind func(any) string, results []expr, render func(func(expr) string) string) expr {
	options, mixed := selectResults(results)
	out.options = options
	if mixed {
		out.shown = render(func(e expr) string { return showSQL(bind, e) })
		out.typ = Text
	}
	return out
}

func operatorExpr(c fctx, n *Node, args []expr, at string) (expr, error) {
	argc := func(min, max int) error {
		if len(args) < min || (max >= 0 && len(args) > max) {
			if min == max {
				return invalid(at, fmt.Sprintf("%s takes %d values", n.Op, min))
			}
			return invalid(at, fmt.Sprintf("%s takes at least %d values", n.Op, min))
		}
		return nil
	}
	numeric := func() error {
		for i, a := range args {
			if !isNumeric(a.typ) || a.list || a.rng {
				return invalid(fmt.Sprintf("%s.args.%d", at, i), n.Op+" needs numbers")
			}
		}
		return nil
	}
	for i, a := range args {
		if (a.rng && n.Op != "between") || (a.list && n.Op != "in") {
			return expr{}, invalid(fmt.Sprintf("%s.args.%d", at, i), "a range or a list fits only between or in")
		}
	}
	switch n.Op {
	case "add", "sub":
		max := -1
		if n.Op == "sub" {
			max = 2
		}
		if err := argc(2, max); err != nil {
			return expr{}, err
		}
		if err := numeric(); err != nil {
			return expr{}, err
		}
		parts := make([]string, len(args))
		for i, a := range args {
			parts[i] = num(a)
		}
		sep := " + "
		if n.Op == "sub" {
			sep = " - "
		}
		return wholeCents(expr{sql: "(" + strings.Join(parts, sep) + ")", typ: sumType(args)}, args), nil
	case "mul":
		if err := argc(2, -1); err != nil {
			return expr{}, err
		}
		if err := numeric(); err != nil {
			return expr{}, err
		}
		parts := make([]string, len(args))
		amounts := 0
		for i, a := range args {
			parts[i] = num(a)
			if a.typ == Money {
				amounts++
			}
		}
		product := "(" + strings.Join(parts, " * ") + ")"
		switch {
		case amounts > 1:
			return expr{}, invalid(at, "an amount times an amount is not an amount")
		case amounts == 1:
			// Whole cents: a product with a fraction of a cent rounds.
			return expr{sql: "tc_round(" + product + ", 0)", typ: Money}, nil
		}
		return expr{sql: product, typ: Number}, nil
	case "div":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if err := numeric(); err != nil {
			return expr{}, err
		}
		scale, err := needScale(n, at)
		if err != nil {
			return expr{}, err
		}
		typ := Number
		if args[0].typ == Money && args[1].typ != Money {
			if scale != 0 {
				return expr{}, invalid(at+".scale", "an amount divided by a number keeps whole cents: use scale 0")
			}
			typ = Money
		}
		return expr{sql: fmt.Sprintf("tc_div(%s, %s, %d)", num(args[0]), num(args[1]), scale), typ: typ}, nil
	case "round":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		if err := numeric(); err != nil {
			return expr{}, err
		}
		scale, err := needScale(n, at)
		if err != nil {
			return expr{}, err
		}
		typ := args[0].typ
		if typ == Bool || typ == "" {
			typ = Number
		}
		return expr{sql: fmt.Sprintf("tc_round(%s, %d)", num(args[0]), scale), typ: typ}, nil
	case "min", "max":
		if err := argc(2, -1); err != nil {
			return expr{}, err
		}
		if err := numeric(); err != nil {
			return expr{}, err
		}
		parts := make([]string, len(args))
		for i, a := range args {
			parts[i] = num(a)
		}
		return wholeCents(expr{sql: n.Op + "(" + strings.Join(parts, ", ") + ")", typ: sumType(args)}, args), nil
	case "eq", "ne":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if !comparable(args[0].typ, args[1].typ) {
			return expr{}, invalid(at, fmt.Sprintf("%s compares values of one kind, not %s and %s", n.Op, args[0].typ, args[1].typ))
		}
		if n.Op == "eq" {
			if sql := selectEq(args); sql != "" {
				return expr{sql: sql, typ: Bool}, nil
			}
		}
		if n.Op == "ne" {
			return expr{sql: "(" + args[0].sql + " IS NOT " + args[1].sql + ")", typ: Bool}, nil
		}
		if sql := linkedEq(c, n, args); sql != "" {
			return expr{sql: sql, typ: Bool}, nil
		}
		return expr{sql: "(" + args[0].sql + " IS " + args[1].sql + ")", typ: Bool, bound: partLinkBound(c, n, args)}, nil
	case "lt", "lte", "gt", "gte":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if !ordered(args[0].typ, args[1].typ) {
			return expr{}, invalid(at, fmt.Sprintf("%s compares numbers, dates or text, not %s and %s", n.Op, args[0].typ, args[1].typ))
		}
		if e, ok := zonedCompare(c, n.Op, args[0], args[1]); ok {
			return e, nil
		}
		return expr{sql: "(" + args[0].sql + " " + comparisons[n.Op] + " " + args[1].sql + ")", typ: Bool, bound: lookupDayBound(c, n, args)}, nil
	case "between":
		e, err := between(c, args, at)
		if err != nil {
			return expr{}, err
		}
		e.bound = lookupDayBound(c, n, args)
		return e, nil
	case "in":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if !args[1].list {
			return expr{}, invalid(at+".args.1", "in needs a list")
		}
		if args[1].sql == "()" {
			return expr{sql: "0", typ: Bool}, nil
		}
		if sql := selectIn(c.bind, args[0], args[1]); sql != "" {
			return expr{sql: sql, typ: Bool}, nil
		}
		return expr{sql: "(" + args[0].sql + " IN " + args[1].sql + ")", typ: Bool}, nil
	case "and", "or":
		if err := argc(2, -1); err != nil {
			return expr{}, err
		}
		parts := make([]string, 0, len(args))
		var bounds []string
		for i, a := range args {
			if a.typ != Bool && a.typ != "" {
				return expr{}, invalid(fmt.Sprintf("%s.args.%d", at, i), n.Op+" needs conditions")
			}
			if !a.unset {
				parts = append(parts, a.sql)
			}
			// A row an and holds for passes each of its terms, so it is inside
			// each term's bounds. An or passes none up.
			if n.Op == "and" && !a.unset {
				bounds = append(bounds, a.boundTerms()...)
			}
		}
		if len(parts) == 0 {
			return unsetCondition, nil
		}
		sql := "(" + strings.Join(parts, " "+strings.ToUpper(n.Op)+" ") + ")"
		return expr{sql: sql, typ: Bool, bound: strings.Join(bounds, " AND "), bounds: bounds}, nil
	case "not":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		if args[0].typ != Bool {
			return expr{}, invalid(at+".args.0", "not needs a condition")
		}
		if args[0].unset {
			return unsetCondition, nil
		}
		// A condition on a blank is false, so its negation is true.
		return expr{sql: "(NOT COALESCE(" + args[0].sql + ", 0))", typ: Bool}, nil
	case "concat":
		if err := argc(1, -1); err != nil {
			return expr{}, err
		}
		parts := make([]string, len(args))
		for i, a := range args {
			parts[i] = "COALESCE(" + asText(c, a) + ", '')"
		}
		return expr{sql: "(" + strings.Join(parts, " || ") + ")", typ: Text}, nil
	case "upper", "lower":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		return expr{sql: n.Op + "(" + asText(c, args[0]) + ")", typ: Text}, nil
	case "natural":
		// The text's natural sort key (NaturalKey): a sort key formula that
		// calls it sorts "A-2" before "A-10".
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		return expr{sql: "tc_natural(" + asText(c, args[0]) + ")", typ: Text}, nil
	case "contains", "startsWith":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		text, part := asText(c, args[0]), asText(c, args[1])
		if n.Op == "contains" {
			return expr{sql: "(instr(lower(" + text + "), lower(" + part + ")) > 0)", typ: Bool}, nil
		}
		return expr{sql: "(substr(lower(" + text + "), 1, length(" + part + ")) = lower(" + part + "))", typ: Bool}, nil
	case "year", "quarter", "month", "fiscalYear", "fiscalPeriod":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		if !isDateLike(args[0].typ) {
			return expr{}, invalid(at+".args.0", n.Op+" needs a date")
		}
		return expr{sql: datePart(c, n.Op, args[0].sql), typ: Number}, nil
	case "addDays", "addMonths":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if !isDateLike(args[0].typ) || !isNumeric(args[1].typ) {
			return expr{}, invalid(at, n.Op+" needs a date and a number")
		}
		count := "CAST(" + num(args[1]) + " AS INTEGER)"
		if n.Op == "addDays" {
			return expr{sql: "date(" + args[0].sql + ", printf('%+d days', " + count + "))", typ: Date}, nil
		}
		return expr{sql: "tc_add_months(" + args[0].sql + ", " + count + ")", typ: Date}, nil
	case "startOfMonth":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		if !isDateLike(args[0].typ) {
			return expr{}, invalid(at+".args.0", "startOfMonth needs a date")
		}
		// A day's first 8 characters are its year and month with both dashes.
		// A blank day stays blank: a NULL day gives NULL, and NULLIF turns an
		// empty text into NULL too, so NULL || the bound day is NULL.
		return expr{sql: "(NULLIF(substr(" + args[0].sql + ", 1, 8), '') || " + c.bind("01") + ")", typ: Date}, nil
	case "diffDays":
		if err := argc(2, 2); err != nil {
			return expr{}, err
		}
		if !isDateLike(args[0].typ) || !isDateLike(args[1].typ) {
			return expr{}, invalid(at, "diffDays needs two dates")
		}
		return expr{sql: "CAST(julianday(substr(" + args[1].sql + ", 1, 10)) - julianday(substr(" + args[0].sql + ", 1, 10)) AS INTEGER)", typ: Number}, nil
	case "if":
		if err := argc(3, 3); err != nil {
			return expr{}, err
		}
		if args[0].typ != Bool {
			return expr{}, invalid(at+".args.0", "if needs a condition first")
		}
		typ, ok := commonType(args[1], args[2])
		if !ok {
			return expr{}, invalid(at, "both results of if are of one kind")
		}
		target, err := oneTarget(args[1:], "if", at)
		if err != nil {
			return expr{}, err
		}
		render := func(value func(expr) string) string {
			return "(CASE WHEN " + args[0].sql + " THEN " + value(args[1]) + " ELSE " + value(args[2]) + " END)"
		}
		out := wholeCents(expr{sql: render(sqlOf), typ: typ}, args[1:])
		out.target = target
		return withResults(out, c.bind, args[1:], render), nil
	case "case":
		if err := argc(2, -1); err != nil {
			return expr{}, err
		}
		// The results are the odd args, then an else (the last of an odd count).
		results := []expr{}
		for i := 0; i+1 < len(args); i += 2 {
			if args[i].typ != Bool {
				return expr{}, invalid(fmt.Sprintf("%s.args.%d", at, i), "case takes condition and result pairs")
			}
			results = append(results, args[i+1])
		}
		if len(args)%2 == 1 {
			results = append(results, args[len(args)-1])
		}
		typ, ok := commonType(results...)
		if !ok {
			return expr{}, invalid(at, "every result of case is of one kind")
		}
		target, err := oneTarget(results, "case", at)
		if err != nil {
			return expr{}, err
		}
		render := func(value func(expr) string) string {
			var b strings.Builder
			b.WriteString("(CASE")
			for i := 0; i+1 < len(args); i += 2 {
				b.WriteString(" WHEN " + args[i].sql + " THEN " + value(args[i+1]))
			}
			if len(args)%2 == 1 {
				b.WriteString(" ELSE " + value(args[len(args)-1]))
			}
			b.WriteString(" END)")
			return b.String()
		}
		out := wholeCents(expr{sql: render(sqlOf), typ: typ}, results)
		out.target = target
		return withResults(out, c.bind, results, render), nil
	case "coalesce":
		if err := argc(1, -1); err != nil {
			return expr{}, err
		}
		typ, ok := commonType(args...)
		if !ok {
			return expr{}, invalid(at, "coalesce takes values of one kind")
		}
		target, err := oneTarget(args, "coalesce", at)
		if err != nil {
			return expr{}, err
		}
		render := func(value func(expr) string) string {
			if len(args) == 1 {
				return value(args[0])
			}
			parts := make([]string, len(args))
			for i, a := range args {
				parts[i] = value(a)
			}
			return "COALESCE(" + strings.Join(parts, ", ") + ")"
		}
		out := expr{sql: render(sqlOf), typ: typ}
		if len(args) > 1 {
			out = wholeCents(out, args)
		}
		out.target = target
		return withResults(out, c.bind, args, render), nil
	case "isEmpty":
		if err := argc(1, 1); err != nil {
			return expr{}, err
		}
		return expr{sql: "(" + args[0].sql + " IS NULL OR " + args[0].sql + " = '')", typ: Bool}, nil
	}
	return expr{}, invalid(at, fmt.Sprintf("unknown operator %q", n.Op))
}

// oneTarget is the source the relations among values point at; two that
// point at different sources are refused, since a record group could not
// read both.
func oneTarget(values []expr, op, at string) (*Source, error) {
	var out *Source
	for _, v := range values {
		if v.target == nil {
			continue
		}
		if out != nil && out.Key != v.target.Key {
			return nil, invalid(at, fmt.Sprintf("the results of %s link to different sources", op))
		}
		out = v.target
	}
	return out, nil
}

// conditionOps match every row in a filter when one of their values is an
// unset param, so an empty filter chip filters nothing.
var conditionOps = map[string]bool{
	"eq": true, "ne": true, "lt": true, "lte": true, "gt": true, "gte": true,
	"between": true, "in": true, "contains": true, "startsWith": true,
}

var comparisons = map[string]string{"lt": "<", "lte": "<=", "gt": ">", "gte": ">="}

func between(c fctx, args []expr, at string) (expr, error) {
	// A date range has no single value to compare: it is only ever the bounds.
	for i, a := range args {
		if a.rng && (len(args) != 2 || i != 1) {
			return expr{}, invalid(fmt.Sprintf("%s.args.%d", at, i), "a date range param is the second of two between values")
		}
	}
	switch {
	case len(args) == 2 && args[1].rng:
		x, r := args[0], args[1]
		if !isDateLike(x.typ) {
			return expr{}, invalid(at+".args.0", "a date range holds dates")
		}
		if r.all {
			// All dates: every row, a row with no day too (R1).
			return expr{sql: "1", typ: Bool}, nil
		}
		if x.typ == DateTime && r.zonedFrom != nil && r.zonedTo != nil {
			return zonedSpan(c, x, r.zonedFrom.start, r.zonedTo.end), nil
		}
		day := "substr(" + x.sql + ", 1, 10)"
		return expr{sql: "(" + day + " >= " + r.lo + " AND " + day + " <= " + r.hi + ")", typ: Bool}, nil
	case len(args) == 3:
		if !ordered(args[0].typ, args[1].typ) || !ordered(args[0].typ, args[2].typ) {
			return expr{}, invalid(at, "between compares numbers, dates or text")
		}
		// Each bound is zoned alone, as the same bound of a gte or lte is.
		if lo, hi := args[1].zoned, args[2].zoned; args[0].typ == DateTime && (lo != nil || hi != nil) {
			x := args[0].sql
			low, high := x+" >= "+args[1].sql, x+" <= "+args[2].sql
			if lo != nil {
				low = x + " >= " + c.bind(lo.start)
			}
			if hi != nil {
				high = x + " < " + c.bind(hi.end)
			}
			return expr{sql: "(" + low + " AND " + high + ")", typ: Bool}, nil
		}
		return expr{sql: "(" + args[0].sql + " >= " + args[1].sql + " AND " + args[0].sql + " <= " + args[2].sql + ")", typ: Bool}, nil
	}
	return expr{}, invalid(at, "between takes a value and a date range param, or a value, a low and a high")
}

func datePart(c fctx, op, day string) string {
	switch op {
	case "year":
		return "CAST(substr(" + day + ", 1, 4) AS INTEGER)"
	case "month":
		return "CAST(substr(" + day + ", 6, 2) AS INTEGER)"
	case "quarter":
		return "((CAST(substr(" + day + ", 6, 2) AS INTEGER) + 2) / 3)"
	case "fiscalYear":
		return "tc_fiscal_year(" + day + ", " + c.fiscalStart() + ")"
	}
	return "tc_fiscal_period(" + day + ", " + c.fiscalStart() + ")"
}

// sumType is the type of a sum, difference, min or max: money when any
// operand is money, else percent when any is a percent, else number.
func sumType(args []expr) FieldType {
	typ := Number
	for _, a := range args {
		if a.typ == Money {
			return Money
		}
		if a.typ == Percent {
			typ = Percent
		}
	}
	return typ
}

// wholeCents rounds an amount that mixes in a non-amount operand: such an
// operand can carry a fraction of a cent. tc_round leaves an integer as it
// is and keeps NULL, so amounts alone stay exact.
func wholeCents(e expr, operands []expr) expr {
	if e.typ != Money {
		return e
	}
	for _, o := range operands {
		if o.typ != Money && o.typ != "" {
			e.sql = "tc_round(" + e.sql + ", 0)"
			return e
		}
	}
	return e
}

func comparable(a, b FieldType) bool {
	if a == "" || b == "" || a == b {
		return true
	}
	if isNumeric(a) && isNumeric(b) {
		return true
	}
	return isDateLike(a) && isDateLike(b) || textual(a) && textual(b)
}

func textual(t FieldType) bool {
	return t == Text || t == Select || t == Relation
}

func ordered(a, b FieldType) bool {
	if isNumeric(a) && isNumeric(b) {
		return true
	}
	return (isDateLike(a) || textual(a)) && (isDateLike(b) || textual(b))
}

// commonType is the type every non-NULL value shares.
func commonType(values ...expr) (FieldType, bool) {
	var typ FieldType
	for _, v := range values {
		switch {
		case v.typ == "":
		case typ == "":
			typ = v.typ
		case !comparable(typ, v.typ):
			return "", false
		case v.typ == Money:
			typ = Money
		}
	}
	return typ, true
}

// aggregateSQL is an aggregate of a value over the rows of a group. A sum of
// no rows is 0, as in the forms engine; SQLite's sum() keeps integers exact
// and raises "integer overflow" instead of rounding. An average divides with
// tc_div, so money averages to whole cents.
func aggregateSQL(op Aggregate, arg string, scale int) string {
	switch op {
	case Sum:
		return "COALESCE(sum(" + arg + "), 0)"
	case Count:
		return "count(" + arg + ")"
	case CountDistinct:
		return "count(DISTINCT " + arg + ")"
	case Min, Max:
		return string(op) + "(" + arg + ")"
	}
	return fmt.Sprintf("(CASE WHEN count(%[1]s) = 0 THEN NULL ELSE tc_div(sum(%[1]s), count(%[1]s), %[2]d) END)", arg, scale)
}

// aggregateType is the type of an aggregate of a value of type t.
func aggregateType(op Aggregate, t FieldType, scale int) FieldType {
	switch op {
	case Count, CountDistinct:
		return Number
	case Avg:
		if t == Money && scale == 0 {
			return Money
		}
		return Number
	}
	if t == Bool {
		return Number
	}
	return t
}

// checkAggregate refuses an aggregate a value of type t cannot have.
func checkAggregate(op Aggregate, t FieldType, scale int, at string) error {
	switch op {
	case Sum, Avg:
		if !isNumeric(t) {
			return invalid(at, fmt.Sprintf("%s needs numbers", op))
		}
		if op == Avg && t == Money && scale != 0 {
			return invalid(at, "an average of amounts keeps whole cents: use scale 0")
		}
	case Count, CountDistinct, Min, Max:
	default:
		return invalid(at, fmt.Sprintf("unknown aggregate %q", op))
	}
	return nil
}

// ctxBase is what every formula context shares: a subtotal is refused (only
// a layout row reads one), an exists belongs in the filter, and an
// aggregate's argument is compiled on a row and checked the same way.
type ctxBase struct{}

func (ctxBase) subtotal(_, at string) (expr, error) {
	return expr{}, invalid(at, "only a computed layout row reads a subtotal")
}

func (ctxBase) exists(n *Node, at string) (expr, error) {
	return expr{}, invalid(at, n.Op+" belongs in the filter")
}

func (ctxBase) lookup(_ *Node, at string) (expr, error) {
	return expr{}, invalid(at, "a lookup is read in a column, the filter, a group, a sort or a label")
}

func (ctxBase) outerPath(_ Path, at string) (expr, error) {
	return expr{}, invalid(at, "outer reads the report's row: use it inside a lookup")
}

func (ctxBase) record(_ string, _ Path, at string) (expr, error) {
	return expr{}, invalid(at, "a record field is read on a group's rows, the rows below them, a sort, a label or a having")
}

// aggregateArg compiles an aggregate's argument over one base row and
// checks that op accepts it.
func (ctxBase) aggregateArg(r *rowsCTE, visiting map[string]bool, idText bool, op Aggregate, arg *Node, scale int, at string) (expr, error) {
	inner := &rowsCtx{r: r, inAggregate: true, visiting: visiting, idText: idText}
	e, err := compileFormula(inner, arg, at+".args.0")
	if err != nil {
		return expr{}, err
	}
	if err := checkAggregate(op, e.typ, scale, at+".args.0"); err != nil {
		return expr{}, err
	}
	return e, nil
}
