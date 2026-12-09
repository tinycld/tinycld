// Package reports is core's report engine. Packages register report sources
// (a collection, its fields and its links); a report spec picks a source and
// columns along those links, and the engine compiles it to one SQL statement
// per pass on the PocketBase database. Every collection the statement reads is
// filtered by the reader's own list rule, so a report never shows a number the
// reader's rules would hide.
//
// Core names no package; tests use fictional zoo_* collections.
package reports

import (
	"fmt"
	"maps"
	"math"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"tinycld.org/core/appstate"
)

// FieldType sets which formats and aggregates a field offers.
type FieldType string

const (
	Text     FieldType = "text"
	Number   FieldType = "number"
	Money    FieldType = "money" // integer cents
	Date     FieldType = "date"
	DateTime FieldType = "datetime"
	Bool     FieldType = "bool"
	Select   FieldType = "select"
	Relation FieldType = "relation" // a record id
	// Percent is never a field's type: percentOfParent and percentOfTotal
	// return it, and the shell formats it.
	Percent FieldType = "percent"
	// Month, Quarter, Year, FiscalYear and Day are never a field's type: a
	// bucketed group row's or pivot column's label carries one, with the raw
	// bucket key as its value, so the client writes the key in words.
	Month      FieldType = "month"
	Quarter    FieldType = "quarter"
	Year       FieldType = "year"
	FiscalYear FieldType = "fiscalYear"
	Day        FieldType = "day"
)

// bucketType is the label type of a bucket's keys, "" for no bucket.
func bucketType(bucket string) FieldType {
	switch bucket {
	case "day":
		return Day
	case "month":
		return Month
	case "quarter":
		return Quarter
	case "year":
		return Year
	case "fiscalYear":
		return FiscalYear
	}
	return ""
}

// Aggregate is how a column summarises in group, subtotal and total rows.
type Aggregate string

const (
	Sum           Aggregate = "sum"
	Count         Aggregate = "count"
	CountDistinct Aggregate = "countDistinct"
	Min           Aggregate = "min"
	Max           Aggregate = "max"
	Avg           Aggregate = "avg"
)

// Common aggregate sets. A field with no Aggregates can be counted.
var (
	SumAll    = []Aggregate{Sum, Avg, Min, Max, Count, CountDistinct}
	MinMax    = []Aggregate{Min, Max, Count, CountDistinct}
	CountOnly = []Aggregate{Count, CountDistinct}
)

// Cardinality says how many target rows a link reaches from one source row.
type Cardinality string

const (
	ToOne  Cardinality = "toOne"
	ToMany Cardinality = "toMany"
)

// Option is one choice of a Select field.
type Option struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// Field is one column a report may show.
type Field struct {
	Key    string // stable; renaming it needs an alias
	Column string // the collection column; "" means Key
	Label  string
	Type   FieldType
	// Aggregates this field offers; nil means CountOnly.
	Aggregates []Aggregate
	// Currency, for a Money field, is the key of a Text field of the same
	// source that holds each row's currency code. "" uses Source.Currency.
	Currency string
	// SameCurrencyAs, on a Text field that a Money field of this source names
	// as its Currency, names the currency field of another source,
	// "<source key>.<field key>": the two fields hold the code of one currency
	// (a stored summary of rows and the rows themselves, say). Amounts of the
	// two sources then combine as amounts of one currency field do, and the
	// engine still checks the codes on each row: where they differ the amount
	// is blank and the run says so. The named field declares no SameCurrencyAs
	// itself; CheckSources refuses a source whose declaration names no
	// registered currency field.
	SameCurrencyAs string
	// Options label a Select field's values.
	Options []Option
	// TextDay, on a Date field, reads a text column that holds a day as
	// YYYY-MM-DD, for a package that stores days as text. The engine reads its
	// first ten characters, as it reads a date column's day.
	TextDay bool
}

// Link is a path from one source to another.
type Link struct {
	Key         string
	Label       string
	Target      string // the target source's key
	Cardinality Cardinality
	// Field is, for ToOne, the single relation column on this source. On a
	// to-one link between two unions a part may map it to a text column that
	// holds the id of a row of one of the target's parts.
	Field string
	// BackField is, for ToMany, the single relation column on the target
	// that points back at this source.
	BackField string
}

// SourcePart is one collection of a union source. The source's rows are the
// rows of every part's collection, each read under that collection's own list
// rule. Columns maps a source key (a field's key, a to-one link's Field, or
// the BackField of a to-many link from another source) to this part's column;
// a key the part does not map reads NULL on its rows. Values gives a field of
// the source a constant on every row of this part (a document kind).
type SourcePart struct {
	Collection string
	Columns    map[string]string
	Values     map[string]any
}

// Source is a collection a report can start from or reach through a link.
type Source struct {
	Key        string // "<package>.<name>", stable
	Collection string
	// Parts makes the source a union of collections (see SourcePart). A union
	// sets Parts and leaves Collection empty; its fields name no Column (each
	// part maps its own) and its to-one links' Field is a key the parts map.
	Parts []SourcePart
	Label string
	// PrimaryKey must be "" or "id": PocketBase relations point at id.
	PrimaryKey string
	Fields     []Field
	Links      []Link
	// Aliases maps an old field or link key to its new key, so a saved
	// report keeps working after a rename.
	Aliases map[string]string
	// Currency is the source's currency, read for the reader (see Heading), at
	// most once per source in one read of a report. It has two uses: it is the
	// fixed currency of Money fields that name no Currency field, and, for a
	// Money field that names one, the currency of the rows a report makes
	// when it reads no rows at all (its total, its fill records, its computed
	// rows and its empty layout sections), which no row gives a currency. A report that reads
	// rows always takes their currencies, and a row whose currency field is
	// blank stays without one. nil means the currency is unknown to the
	// engine, and such rows have none.
	Currency func(app core.App, reader *core.RequestInfo) string
	// FiscalStartMonth (1-12) drives fiscalYear, fiscalPeriod and the fiscal
	// period presets when this source is a report's base. nil means 1. It runs
	// once per read of a report, for that read's reader (see Heading).
	FiscalStartMonth func(app core.App, reader *core.RequestInfo) int
	// Heading is the name a report on this base source prints above its title
	// (a business name), read once per run for the run's reader. reader is the
	// signed-in user the run is for (never nil, never a superuser) with the
	// request's headers and query string, as the run's list rules see
	// them. reader is
	// read-only: the run's list rules use the same request, so a change to it
	// changes what the whole run may read. Return only what that reader may
	// see: read through FindViewableRecord. nil prints the organization's
	// name.
	Heading func(app core.App, reader *core.RequestInfo) string
	// Watch names the collections Heading, FiscalStartMonth and Currency
	// read. A run that reads this source subscribes to them too, so a
	// settings change runs an open report again.
	Watch []string
	// Admit refuses a read of this source before anything is read, for a
	// reader the package cannot serve (a param it needs is missing, or names
	// something the reader cannot see). nil admits every reader.
	Admit func(app core.App, reader *core.RequestInfo) error
	// NotLive marks a source too large to read again on every change. A run
	// that reads one of this source's collections is Manual: it carries no
	// data topics, so it runs again only when the reader asks. A shipped
	// report with Live set is the exception.
	NotLive bool
}

var (
	sourceKeyRe = regexp.MustCompile(`^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$`)
	memberKeyRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)
)

// idField is offered on every source, so a report can count linked rows.
var idField = Field{Key: "id", Column: "id", Label: "ID", Type: Relation, Aggregates: CountOnly}

var (
	mu      sync.RWMutex
	sources = map[string]*Source{}
)

// refusedKey holds, for one app, the sources CheckSources refused on that
// app's database, each with its reason. Sources are registered once for the
// process, but two apps can differ in a collection, a column or a rule, so a
// refusal belongs to the app that was checked. CheckSources stores a new map
// each time and never changes a stored one, so a reader needs no lock.
var refusedKey = appstate.NewKey[map[string]string]("reports.refused")

// RegisterSource adds a package's source. Call it from the package's
// Register(app). Registering a key again replaces the source, so a dev
// reload does not duplicate it. A malformed source panics at boot: it is a
// wiring mistake in the package's code. What needs the database (the
// collection, its columns, its list rule) is checked for each app when it
// starts; see CheckSources. A source an app refused stays refused there until
// CheckSources runs on that app again.
func RegisterSource(src Source) {
	// The registry keeps its own copies: validation fills in default columns.
	src.Fields = slices.Clone(src.Fields)
	src.Links = slices.Clone(src.Links)
	src.Aliases = maps.Clone(src.Aliases)
	src.Parts = slices.Clone(src.Parts)
	for i := range src.Parts {
		src.Parts[i].Columns = maps.Clone(src.Parts[i].Columns)
		src.Parts[i].Values = maps.Clone(src.Parts[i].Values)
	}
	if err := validateSource(&src); err != nil {
		panic(fmt.Sprintf("reports.RegisterSource(%q): %v", src.Key, err))
	}
	if !slices.ContainsFunc(src.Fields, func(f Field) bool { return f.Key == idField.Key }) {
		src.Fields = append([]Field{idField}, src.Fields...)
	}
	mu.Lock()
	defer mu.Unlock()
	sources[src.Key] = &src
}

func validateSource(src *Source) error {
	if !sourceKeyRe.MatchString(src.Key) {
		return fmt.Errorf("key must look like \"<package>.<name>\"")
	}
	union := len(src.Parts) > 0
	switch {
	case src.Label == "" || (src.Collection == "" && !union):
		return fmt.Errorf("a source needs a collection and a label")
	case union && src.Collection != "":
		return fmt.Errorf("a union source names its collections in its parts, not in Collection")
	case union && len(src.Parts) < 2:
		return fmt.Errorf("a union source has at least two parts")
	}
	if src.PrimaryKey != "" && src.PrimaryKey != "id" {
		return fmt.Errorf("primary key must be id: PocketBase relations point at id")
	}
	for _, w := range src.Watch {
		if w == "" {
			return fmt.Errorf("a watched collection needs a name")
		}
	}
	keys := map[string]bool{}
	claim := func(key string) error {
		if !memberKeyRe.MatchString(key) {
			return fmt.Errorf("invalid key %q", key)
		}
		if keys[key] {
			return fmt.Errorf("key %q is used twice", key)
		}
		keys[key] = true
		return nil
	}
	for i := range src.Fields {
		f := &src.Fields[i]
		if err := claim(f.Key); err != nil {
			return err
		}
		if union && f.Column != "" && f.Column != f.Key {
			return fmt.Errorf("field %q: a union source's parts map its columns", f.Key)
		}
		if f.Column == "" {
			f.Column = f.Key
		}
		if err := validateField(src, f); err != nil {
			return fmt.Errorf("field %q: %w", f.Key, err)
		}
	}
	for _, l := range src.Links {
		if err := claim(l.Key); err != nil {
			return err
		}
		if err := validateLink(l); err != nil {
			return fmt.Errorf("link %q: %w", l.Key, err)
		}
	}
	if union {
		if err := validateParts(src); err != nil {
			return err
		}
	}
	for from, to := range src.Aliases {
		if keys[from] {
			return fmt.Errorf("alias %q is still a key", from)
		}
		if !keys[to] && to != idField.Key {
			return fmt.Errorf("alias %q points at %q, which is not a field or link", from, to)
		}
	}
	return nil
}

func validateField(src *Source, f *Field) error {
	if f.Label == "" {
		return fmt.Errorf("a field needs a label")
	}
	switch f.Type {
	case Text, Number, Money, Date, DateTime, Bool, Select, Relation:
	default:
		return fmt.Errorf("unknown type %q", f.Type)
	}
	if f.TextDay && f.Type != Date {
		return fmt.Errorf("only a date field reads a text day")
	}
	numeric := f.Type == Number || f.Type == Money
	for _, a := range f.Aggregates {
		switch a {
		case Sum, Avg:
			if !numeric {
				return fmt.Errorf("%s needs a number or money field", a)
			}
		case Count, CountDistinct, Min, Max:
		default:
			return fmt.Errorf("unknown aggregate %q", a)
		}
	}
	if (f.Type == Select) != (len(f.Options) > 0) {
		return fmt.Errorf("a select field, and only a select field, lists options")
	}
	if f.Currency != "" {
		if f.Type != Money {
			return fmt.Errorf("only a money field names a currency field")
		}
		i := slices.IndexFunc(src.Fields, func(c Field) bool { return c.Key == f.Currency })
		if i < 0 || src.Fields[i].Type != Text {
			return fmt.Errorf("currency field %q is not a text field of this source", f.Currency)
		}
	}
	if f.SameCurrencyAs != "" {
		names := func(m Field) bool { return m.Type == Money && m.Currency == f.Key }
		dot := strings.LastIndex(f.SameCurrencyAs, ".")
		switch {
		case f.Type != Text || !slices.ContainsFunc(src.Fields, names):
			return fmt.Errorf("only a currency field of a money field names another source's currency field")
		case dot < 0 || !sourceKeyRe.MatchString(f.SameCurrencyAs[:dot]) || !memberKeyRe.MatchString(f.SameCurrencyAs[dot+1:]):
			return fmt.Errorf("the same-currency field %q must look like \"<source key>.<field key>\"", f.SameCurrencyAs)
		case f.SameCurrencyAs[:dot] == src.Key:
			return fmt.Errorf("the same-currency field %q is a field of this source", f.SameCurrencyAs)
		}
	}
	// The engine never adds amounts it cannot tell apart by currency.
	if f.Type == Money && f.Currency == "" && src.Currency == nil {
		return fmt.Errorf("a money field names its currency field, or the source sets Currency")
	}
	return nil
}

func validateLink(l Link) error {
	if l.Label == "" || l.Target == "" {
		return fmt.Errorf("a link needs a label and a target source")
	}
	switch l.Cardinality {
	case ToOne:
		if l.Field == "" || l.BackField != "" {
			return fmt.Errorf("a to-one link names its relation Field and no BackField")
		}
	case ToMany:
		if l.BackField == "" || l.Field != "" {
			return fmt.Errorf("a to-many link names the target's BackField and no Field")
		}
	default:
		return fmt.Errorf("a link declares its cardinality (ToOne or ToMany)")
	}
	return nil
}

// Sources returns the sources a report on app may use, sorted by key: every
// registered source CheckSources has not refused for app.
func Sources(app core.App) []Source {
	refused := refusedKey.Get(app)
	mu.RLock()
	defer mu.RUnlock()
	out := make([]Source, 0, len(sources))
	for key, src := range sources {
		if _, bad := refused[key]; !bad {
			out = append(out, *src)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

// Refused returns the sources CheckSources refused for app, each with its
// reason.
func Refused(app core.App) map[string]string {
	return maps.Clone(refusedKey.Get(app))
}

// lookupSource returns a source a report on app may use, or nil for an
// unknown key or a source CheckSources refused for app.
func lookupSource(app core.App, key string) *Source {
	if _, bad := refusedKey.Get(app)[key]; bad {
		return nil
	}
	return lookupRegistered(key)
}

// lookupRegistered returns a registered source, refused or not. Load uses it
// to resolve aliases, which needs no app; bind refuses what the app refused.
func lookupRegistered(key string) *Source {
	mu.RLock()
	defer mu.RUnlock()
	return sources[key]
}

// field and link find a member by key. They do not follow aliases.
func (s *Source) field(key string) *Field {
	for i := range s.Fields {
		if s.Fields[i].Key == key {
			return &s.Fields[i]
		}
	}
	return nil
}

func (s *Source) link(key string) *Link {
	for i := range s.Links {
		if s.Links[i].Key == key {
			return &s.Links[i]
		}
	}
	return nil
}

func (f *Field) allows(a Aggregate) bool {
	if f.Aggregates == nil {
		return slices.Contains(CountOnly, a)
	}
	return slices.Contains(f.Aggregates, a)
}

// ResetForTesting empties the registry and the shipped reports. Tests
// register their own. Refusals live on each app, so a test's new app starts
// with none.
func ResetForTesting() {
	mu.Lock()
	sources = map[string]*Source{}
	mu.Unlock()
	shippedMu.Lock()
	shipped = map[string]Shipped{}
	shippedMu.Unlock()
}

// validateParts checks a union's parts against its fields and links: every
// part has its own collection, maps keys to columns and gives fields constants
// that fit them, and every field and to-one link is read by at least one part.
func validateParts(src *Source) error {
	fields := map[string]*Field{}
	for i := range src.Fields {
		fields[src.Fields[i].Key] = &src.Fields[i]
	}
	seen := map[string]bool{}
	read := map[string]bool{}
	// A link's Field is a stored column, so a constant cannot give it.
	mapped := map[string]bool{}
	for i, p := range src.Parts {
		if p.Collection == "" {
			return fmt.Errorf("part %d needs a collection", i)
		}
		if seen[p.Collection] {
			return fmt.Errorf("part %d: collection %q is a part twice", i, p.Collection)
		}
		seen[p.Collection] = true
		for _, key := range slices.Sorted(maps.Keys(p.Columns)) {
			column := p.Columns[key]
			switch {
			case key == idField.Key || !memberKeyRe.MatchString(key):
				return fmt.Errorf("part %q: %q is not a key a part maps", p.Collection, key)
			case column == "":
				return fmt.Errorf("part %q: key %q maps no column", p.Collection, key)
			}
			read[key] = true
			mapped[key] = true
		}
		for _, key := range slices.Sorted(maps.Keys(p.Values)) {
			v := p.Values[key]
			f := fields[key]
			switch {
			case f == nil || key == idField.Key:
				return fmt.Errorf("part %q: value %q is not a field of the source", p.Collection, key)
			case p.Columns[key] != "":
				return fmt.Errorf("part %q: %q is both a column and a value", p.Collection, key)
			case !constantFits(f, v):
				return fmt.Errorf("part %q: value %v does not fit the %s field %q", p.Collection, v, f.Type, key)
			}
			read[key] = true
		}
	}
	for _, f := range src.Fields {
		if f.Key != idField.Key && !read[f.Key] {
			return fmt.Errorf("field %q: no part maps it or gives it a value", f.Key)
		}
	}
	for _, l := range src.Links {
		if l.Cardinality == ToOne && !mapped[l.Field] {
			return fmt.Errorf("link %q: no part maps its field %q", l.Key, l.Field)
		}
	}
	return nil
}

// constantFits is whether a part's constant can be a value of f: text for a
// text field, one of its options for a select, a number for a number or money
// field, true or false for a yes/no field.
func constantFits(f *Field, v any) bool {
	switch f.Type {
	case Text:
		_, ok := v.(string)
		return ok
	case Select:
		s, ok := v.(string)
		return ok && slices.ContainsFunc(f.Options, func(o Option) bool { return o.Value == s })
	case Number, Money:
		switch n := v.(type) {
		case int, int64:
			return true
		case float64:
			return !math.IsNaN(n) && !math.IsInf(n, 0)
		}
	case Bool:
		_, ok := v.(bool)
		return ok
	}
	return false
}

// collections are the collections a source reads: its one collection, or
// each part's, in part order.
func (s *Source) collections() []string {
	if len(s.Parts) == 0 {
		return []string{s.Collection}
	}
	out := make([]string, len(s.Parts))
	for i, p := range s.Parts {
		out[i] = p.Collection
	}
	return out
}

// unionKeys are the keys a union's rule CTE projects besides id, sorted: its
// fields, its to-one links' fields and every key a part maps or gives a value.
func (s *Source) unionKeys() []string {
	set := map[string]bool{}
	for _, f := range s.Fields {
		if f.Key != idField.Key {
			set[f.Key] = true
		}
	}
	for _, l := range s.Links {
		if l.Cardinality == ToOne {
			set[l.Field] = true
		}
	}
	for _, p := range s.Parts {
		for k := range p.Columns {
			set[k] = true
		}
		for k := range p.Values {
			set[k] = true
		}
	}
	return slices.Sorted(maps.Keys(set))
}
