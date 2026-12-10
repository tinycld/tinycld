package reports

import (
	"fmt"

	validation "github.com/pocketbase/ozzo-validation/v4"
)

// bindValuePath binds a filter's or formula's path: to-one links, then a
// field. A link to a source CheckSources refused for the plan's app is
// unknown. bind did not resolve this path, so admit did not ask the sources
// it reaches: they are asked here (admitLate), before the statement that
// reads them is sent.
func (c *compiler) bindValuePath(src *Source, path Path, at string, kind pathKind) (*pathPlan, error) {
	b := &binder{app: c.p.app, invalid: map[string]validation.Error{}, unknown: map[string]validation.Error{}}
	p := b.path(src, path, at, kind, "")
	if err := b.err(); err != nil {
		return nil, err
	}
	if err := c.admitLate(b.read); err != nil {
		return nil, err
	}
	return p, nil
}

func paramOf(c *compiler, id, at string) (paramValue, error) {
	v, ok := c.params[id]
	if !ok {
		return paramValue{}, unknownRef(at, "unknown_param", fmt.Sprintf("the report has no param %q", id))
	}
	return v, nil
}

func unknownColumn(at, id string) *SpecError {
	return unknownRef(at, "unknown_column", fmt.Sprintf("the report has no column %q", id))
}

// enter guards a formula column against reading itself.
func enter(visiting map[string]bool, id, at string) (func(), error) {
	if visiting[id] {
		return nil, invalid(at, fmt.Sprintf("the formula of %q reads itself", id))
	}
	visiting[id] = true
	return func() { delete(visiting, id) }, nil
}

// joinCtx compiles inside w's own select: the filter, a group key, the
// pivot key. Paths join from the scope's base after prefix (an exists where
// reads the linked rows' paths). It reads row values only: no totals and no
// running values.
type joinCtx struct {
	ctxBase
	r        *rowsCTE
	sc       *scope
	prefix   []hopPlan
	src      *Source
	isFilter bool
	visiting map[string]bool
	// records reads a group's record by its group key, which w holds once its
	// group keys are in: a carried currency's key is read so (valueCurrencies).
	records bool
}

func (j *joinCtx) col(id, at string) (expr, error) {
	if len(j.prefix) > 0 || j.sc != j.r.root {
		return expr{}, invalid(at, "a where reads paths of the linked rows, not report columns")
	}
	cp := j.r.c.p.byID[id]
	if cp == nil {
		return expr{}, unknownColumn(at, id)
	}
	done, err := enter(j.visiting, id, at)
	if err != nil {
		return expr{}, err
	}
	defer done()
	if j.records && cp.path == nil && cp.nest == 0 && cp.col.Aggregate == "" {
		inner := j.r.join(false)
		inner.visiting, inner.records = j.visiting, true
		return compileFormula(inner, cp.col.Formula, cp.formulaAt())
	}
	return j.r.rowValue(cp, at, j.visiting)
}

// path reads a field after the scope's prefix. An amount carries its currency
// (amountCurrency), which comparisons and amount params are checked in
// (currencyGuard).
func (j *joinCtx) path(p Path, at string) (expr, error) {
	bound, err := j.r.c.bindValuePath(j.src, p, at, pathValue)
	if err != nil {
		return expr{}, err
	}
	hops := append(append([]hopPlan{}, j.prefix...), bound.hops...)
	e := j.sc.value(&pathPlan{hops: hops, field: bound.field, target: bound.target})
	return withCurrency(e, j.amountCurrency(hops, bound)), nil
}

// amountCurrency is the currency of a money path: its currency field, by the
// currency key w keeps for it (rows() keeps one for every amount the report's
// columns, labels, havings and sorts read, so the two combine), else read
// beside it; or its source's fixed currency.
func (j *joinCtx) amountCurrency(hops []hopPlan, bound *pathPlan) currency {
	sql, fixed := amountCurrencyOf(j.sc, hops, bound)
	switch {
	case sql != "":
		if name, ok := j.r.byExpr[sql]; ok && j.sc == j.r.root {
			return currency{key: name, field: currencyField(bound)}
		}
		return currency{sql: sql, id: "row:" + sql, field: currencyField(bound)}
	case fixed != nil:
		return currency{fixed: fixed}
	}
	return currency{}
}

// record is refused: the filter, a group key and a fill read base rows
// before any group has a record (R21). A currency key reads it by the
// group key's own expression.
func (j *joinCtx) record(group string, p Path, at string) (expr, error) {
	if !j.records {
		return expr{}, invalid(at, "the filter, a group key and a fill read rows before they are grouped: read the field through a path")
	}
	c := j.r.c
	gi, target, err := c.recordOf(group, at)
	if err != nil {
		return expr{}, err
	}
	bound, err := c.bindRecordPath(target, p, at)
	if err != nil {
		return expr{}, err
	}
	key := j.r.inner(fmt.Sprintf("w.k%d", gi))
	e := recordExpr(bound)
	e.sql = recordSQL(j.r.s, target, bound, key)
	e.cur = recordCurrency(j.r.s, target, bound, key, recordCurrencyID(group, p))
	return e, nil
}

func (j *joinCtx) param(id, at string) (expr, error) {
	v, err := paramOf(j.r.c, id, at)
	if err != nil {
		return expr{}, err
	}
	return paramLeaf(j.r.c, j.sc.s, j, id, v)
}

func (j *joinCtx) aggregate(op Aggregate, _ *Node, _ int, at string) (expr, error) {
	return expr{}, invalid(at, fmt.Sprintf("%s totals rows: use it in a column, not in a filter or a group", op))
}

func (j *joinCtx) window(op string, _ *Node, _ int, at string) (expr, error) {
	return expr{}, invalid(at, op+" reads the rows a report shows: use it in a column")
}

func (j *joinCtx) exists(n *Node, at string) (expr, error) {
	if !j.isFilter {
		return expr{}, invalid(at, n.Op+" belongs in the filter")
	}
	link, err := j.r.c.bindValuePath(j.src, n.Link, at+".link", pathLinks)
	if err != nil {
		return expr{}, err
	}
	mk := func(sc *scope, hops []hopPlan) fctx {
		src := sc.src
		if len(hops) > 0 {
			src = hops[len(hops)-1].to
		}
		return &joinCtx{r: j.r, sc: sc, prefix: hops, src: src, isFilter: true, visiting: j.visiting}
	}
	return j.sc.exists(j.prefix, link, n.Where, mk, at)
}

func (j *joinCtx) bind(v any) string                       { return j.sc.s.bind(v) }
func (j *joinCtx) fiscalStart() string                     { return j.bind(int64(j.r.c.fiscal)) }
func (j *joinCtx) readerDay(day string) *zonedDay          { return j.r.c.readerDay(day) }
func (j *joinCtx) filter() bool                            { return j.isFilter }
func (j *joinCtx) label(e expr) string                     { return j.r.c.textOf(j.sc.s, e) }
func (j *joinCtx) lookup(n *Node, at string) (expr, error) { return lookupIn(j, j.r, n, at) }

// currencySQL reads a currency key by its expression: the context compiles
// inside w's own select.
func (j *joinCtx) currencySQL(cur currency) string {
	return currencyCode(j, j.r.c, cur, func(key string) string { return j.r.inner("w." + key) })
}
