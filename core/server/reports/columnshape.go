package reports

import (
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/ganigeorgiev/fexpr"
)

// columnTerm is the membership term of a column rule (columnShapeOf): a field
// of another collection's row, read through an @collection alias, equal
// ("?=") to a column of the rule's own row.
type columnTerm struct {
	// column is the field of the rule's own row.
	column string
	// grant is the @collection field, as the rule writes it.
	grant string
}

// columnShape is a column rule taken apart (columnShapeOf). A rule whose only
// term that reads the row is its membership term keeps its own text: base,
// filter and the two sides are blank.
type columnShape struct {
	term columnTerm
	// base is the rule's text less the terms that read the row, the
	// membership term kept: the rule the list of the column's values is
	// built from.
	base string
	// filter holds the terms that read only the row: plain columns of the
	// row, compared with constants. Joined by AND.
	filter string
	// rowSide and grantSide are the two sides of the one term that is an OR
	// of parts that read only the row (rowSide) and parts that read only the
	// membership term's joined row (grantSide). Both blank for a rule with no
	// such term.
	rowSide, grantSide string
}

// grantField is an @collection field with no path past it and no modifier:
// "@collection.name.field" or "@collection.name:alias.field".
var grantField = regexp.MustCompile(`^@collection\.\w+(:\w+)?\.\w+$`)

// columnShapeOf finds a column rule: a rule whose terms are joined by AND,
// where one term (the membership term) reads the row as
// "<grant field> ?= <column>" (either side). Every other term reads no row,
// or reads only plain columns of the row compared with constants (a filter
// term), or is an OR whose parts each read only such columns or only fields
// of the membership term's joined row (one such term at most). PocketBase
// joins one row for each @collection alias, so such a rule allows a row
// exactly when it passes the filter terms and either its column is one of
// the grant field's values in the joined rows that meet the terms that read
// no row, while it passes the row side of the OR, or its column is one of
// those values in the joined rows that also meet the grant side. Both lists
// do not depend on the row. Any other rule (an OR around the membership term,
// a second membership term, an operator other than "?=" in it, a relation
// path, a multi-valued column, a function, a part that reads the row and a
// joined row at once, another alias) gives false, and the caller keeps the
// general form.
//
// "=" with no "?" is not this shape: PocketBase holds it against every joined
// row, not one.
func columnShapeOf(rule string, col *core.Collection) (columnShape, bool) {
	groups, err := fexpr.Parse(rule)
	if err != nil {
		return columnShape{}, false
	}
	terms := conjuncts(groups)
	var shape columnShape
	found := false
	membership := -1
	for i, term := range terms {
		names := rowNamesOf(term, col)
		if len(names) == 0 {
			continue
		}
		ct, ok := membershipTermOf(term, names)
		if !ok {
			continue
		}
		if found {
			return columnShape{}, false
		}
		found, membership, shape.term = true, i, ct
	}
	if !found || !isScalarColumn(col, shape.term.column) {
		return columnShape{}, false
	}
	prefix := shape.term.grant[:strings.LastIndex(shape.term.grant, ".")+1]
	var base, filter []string
	split := false
	plain := true
	for i, term := range terms {
		text, ok := ruleText(term)
		if !ok {
			return columnShape{}, false
		}
		if i == membership || len(rowNamesOf(term, col)) == 0 {
			base = append(base, text)
			continue
		}
		plain = false
		if readsOnlyRow(term, col) {
			filter = append(filter, text)
			continue
		}
		rowSide, grantSide, ok := splitOf(term, col, prefix)
		if !ok || split {
			return columnShape{}, false
		}
		split, shape.rowSide, shape.grantSide = true, rowSide, grantSide
	}
	if plain {
		return columnShape{term: shape.term}, true
	}
	shape.base = strings.Join(base, " && ")
	shape.filter = strings.Join(filter, " && ")
	return shape, true
}

// membershipTermOf reads term as "<grant field> ?= <column>" (either side),
// where names are the row names it reads.
func membershipTermOf(term any, names []string) (columnTerm, bool) {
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
	return columnTerm{column: right.Literal, grant: left.Literal}, true
}

// splitOf reads term as an OR of parts that each read only plain columns of
// the row (readsOnlyRow) or only fields of the joined row of prefix
// ("@collection.name:alias.") and constants. A run of parts joined by AND is
// one part, as SQL binds AND before OR. rowSide and grantSide are the parts
// of each kind, joined by OR.
func splitOf(term any, col *core.Collection, prefix string) (rowSide, grantSide string, ok bool) {
	list, isList := term.([]fexpr.ExprGroup)
	if !isList {
		return "", "", false
	}
	var runs [][]fexpr.ExprGroup
	for i, g := range list {
		if i == 0 || g.Join == fexpr.JoinOr {
			runs = append(runs, nil)
		}
		runs[len(runs)-1] = append(runs[len(runs)-1], g)
	}
	var rows, grants []string
	for _, run := range runs {
		text, ok := ruleText(run)
		if !ok {
			return "", "", false
		}
		switch {
		case readsOnlyRow(run, col):
			rows = append(rows, text)
		case readsOnlyGrant(run, col, prefix):
			grants = append(grants, text)
		default:
			return "", "", false
		}
	}
	if len(rows) == 0 || len(grants) == 0 {
		return "", "", false
	}
	return strings.Join(rows, " || "), strings.Join(grants, " || "), true
}

// tokensOf lists every token of item that is not a join or sign, and false
// for an item of a kind not known here.
func tokensOf(item any) ([]fexpr.Token, bool) {
	switch v := item.(type) {
	case fexpr.Expr:
		return []fexpr.Token{v.Left, v.Right}, true
	case fexpr.ExprGroup:
		return tokensOf(v.Item)
	case []fexpr.ExprGroup:
		var out []fexpr.Token
		for _, g := range v {
			ts, ok := tokensOf(g.Item)
			if !ok {
				return nil, false
			}
			out = append(out, ts...)
		}
		return out, true
	}
	return nil, false
}

// isConstantName is true for true, false and null where the collection has no
// field of that name: PocketBase reads them as constants.
func isConstantName(literal string, col *core.Collection) bool {
	switch strings.ToLower(literal) {
	case "true", "false", "null":
		return col.Fields.GetByName(literal) == nil
	}
	return false
}

// readsOnlyRow is true when item reads at least one column of the row and
// nothing but plain columns of the row (isScalarColumn) and constants: no
// request, no other collection, no relation path, no modifier, no function.
func readsOnlyRow(item any, col *core.Collection) bool {
	tokens, ok := tokensOf(item)
	if !ok {
		return false
	}
	row := false
	for _, t := range tokens {
		switch t.Type {
		case fexpr.TokenText, fexpr.TokenNumber:
		case fexpr.TokenIdentifier:
			if isConstantName(t.Literal, col) {
				continue
			}
			if !isScalarColumn(col, t.Literal) {
				return false
			}
			row = true
		default:
			return false
		}
	}
	return row
}

// readsOnlyGrant is true when item reads nothing but fields of the joined row
// of prefix (no path past the field, no modifier) and constants.
func readsOnlyGrant(item any, col *core.Collection, prefix string) bool {
	tokens, ok := tokensOf(item)
	if !ok {
		return false
	}
	for _, t := range tokens {
		switch t.Type {
		case fexpr.TokenText, fexpr.TokenNumber:
		case fexpr.TokenIdentifier:
			if isConstantName(t.Literal, col) {
				continue
			}
			if !grantField.MatchString(t.Literal) || !strings.HasPrefix(t.Literal, prefix) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

// ruleText writes item back as rule text that parses to the same terms: each
// list in parentheses, each text quoted again with its backslashes and double
// quotes escaped. A token of a kind not known here gives false.
func ruleText(item any) (string, bool) {
	switch v := item.(type) {
	case fexpr.Expr:
		left, ok := tokenText(v.Left)
		if !ok {
			return "", false
		}
		right, ok := tokenText(v.Right)
		if !ok {
			return "", false
		}
		return left + " " + string(v.Op) + " " + right, true
	case fexpr.ExprGroup:
		return ruleText(v.Item)
	case []fexpr.ExprGroup:
		var b strings.Builder
		b.WriteString("(")
		for i, g := range v {
			if i > 0 {
				b.WriteString(" " + string(g.Join) + " ")
			}
			text, ok := ruleText(g.Item)
			if !ok {
				return "", false
			}
			b.WriteString(text)
		}
		b.WriteString(")")
		return b.String(), true
	}
	return "", false
}

// textEscaper quotes a text token's value as the fexpr scanner reads it back.
var textEscaper = strings.NewReplacer(`\`, `\\`, `"`, `\"`)

func tokenText(t fexpr.Token) (string, bool) {
	switch t.Type {
	case fexpr.TokenIdentifier, fexpr.TokenNumber:
		return t.Literal, true
	case fexpr.TokenText:
		return `"` + textEscaper.Replace(t.Literal) + `"`, true
	case fexpr.TokenFunction:
		args, ok := t.Meta.([]fexpr.Token)
		if !ok {
			return "", false
		}
		parts := make([]string, len(args))
		for i, a := range args {
			text, ok := tokenText(a)
			if !ok {
				return "", false
			}
			parts[i] = text
		}
		return t.Literal + "(" + strings.Join(parts, ", ") + ")", true
	}
	return "", false
}
