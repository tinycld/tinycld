// tinycld/core/server/automation/defs.go
//
// Wire types for server/automation_defs.json, the generator's materialization
// of every package's automation.ts (plus core's built-ins). JSON-tagged
// mirrors, same rationale as the DAV Source mirrors: the TS side owns the
// authoring format, Go consumes a stable wire shape.
package automation

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/appstate"
)

// FieldRef decodes both wire forms: "subject" and {"key":..., "label":...}.
type FieldRef struct {
	Key   string
	Label string
	// Markdown marks a column whose value is already markdown (a card
	// description), so a markdown param copies it as it is instead of
	// escaping its formatting into raw characters.
	Markdown bool
}

func (f *FieldRef) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '"' {
		return json.Unmarshal(b, &f.Key)
	}
	var obj struct {
		Key      string `json:"key"`
		Label    string `json:"label"`
		Markdown bool   `json:"markdown"`
	}
	if err := json.Unmarshal(b, &obj); err != nil {
		return err
	}
	f.Key, f.Label, f.Markdown = obj.Key, obj.Label, obj.Markdown
	return nil
}

// SetValue decodes {param}, {context}, or a bare literal.
type SetValue struct {
	Param   string
	Context string
	Literal any
}

func (s *SetValue) UnmarshalJSON(b []byte) error {
	var obj map[string]any
	if err := json.Unmarshal(b, &obj); err == nil {
		if p, ok := obj["param"].(string); ok {
			s.Param = p
			return nil
		}
		if c, ok := obj["context"].(string); ok {
			s.Context = c
			return nil
		}
	}
	return json.Unmarshal(b, &s.Literal)
}

type TriggerDef struct {
	ID         string     `json:"id"`
	Label      string     `json:"label"`
	Collection string     `json:"collection"`
	On         string     `json:"on"`
	Watch      []string   `json:"watch"`
	Fields     []FieldRef `json:"fields"`
	OwnerField string     `json:"ownerField"`
	Synthetic  string     `json:"synthetic"`
	// ExtraFields are values beyond the record's columns, supplied per rule
	// by the trigger's FieldsResolver.
	ExtraFields []ExtraField `json:"extraFields"`
}

// ExtraField is a value a trigger offers beyond its record's columns, filled
// at run time by the trigger's FieldsResolver. Rules read it as fields.<Key>.
type ExtraField struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Type  string `json:"type"`
}

type RecordOp struct {
	Type   string              `json:"type"`
	Target string              `json:"target"`
	Set    map[string]SetValue `json:"set"`
}

type ParamDef struct {
	Key     string   `json:"key"`
	Field   string   `json:"field"`
	Type    string   `json:"type"`
	Label   string   `json:"label"`
	Options []string `json:"options"`
	// RelationTarget names the collection a typed relation param picks from.
	// Column params leave it empty — their target resolves from the column.
	RelationTarget string `json:"relationTarget"`
	// Required means the action cannot run without a non-empty value. Relation
	// params are always enforced; a text param is optional unless it says so,
	// because most legitimately accept an empty string. core:notify's title
	// does not — it becomes notifications.title, which the schema requires.
	Required bool `json:"required"`
	// Recipient marks a param that names who a message is sent to (an email
	// address). Web forms refuse a recipient filled from a form's answers
	// unless the form asks for proof of work: otherwise a bot could make the
	// server send mail to any address.
	Recipient bool `json:"recipient"`
	// Markdown marks a param whose value is rendered as markdown (a card
	// description). Every value a template puts into it is escaped, so a
	// form answer or a record's text reads as text, never as markup.
	Markdown bool `json:"markdown"`
	// RelationMatch limits a relation param to records whose fields equal
	// these values: the picker lists only them and the engine refuses any
	// other.
	RelationMatch map[string]any `json:"relationMatch"`
	// RelationCreate lets the picker make a new record of the target from
	// the name a person types, with these field values.
	RelationCreate *RelationCreate `json:"relationCreate"`
}

// RelationCreate describes the record a relation picker makes. The client
// makes it as the person, so the target collection's own rules apply.
type RelationCreate struct {
	Label      string         `json:"label"`
	NameField  string         `json:"nameField"`
	NameSuffix string         `json:"nameSuffix,omitempty"`
	OwnerField string         `json:"ownerField,omitempty"`
	Values     map[string]any `json:"values,omitempty"`
}

type ActionDef struct {
	ID         string     `json:"id"`
	Label      string     `json:"label"`
	Kind       string     `json:"kind"`
	Collection string     `json:"collection"`
	Op         RecordOp   `json:"op"`
	Params     []ParamDef `json:"params"`
}

type PackageDefs struct {
	Slug     string       `json:"slug"`
	Triggers []TriggerDef `json:"triggers"`
	Actions  []ActionDef  `json:"actions"`
}

type Defs struct {
	Packages []PackageDefs `json:"packages"`
	// RecordLabels is every package's manifest recordLabels, keyed by
	// collection name: how a relation placeholder names the record it
	// points at (record_labels.go).
	RecordLabels map[string]RecordLabelDecl `json:"recordLabels,omitempty"`
}

type QualifiedTrigger struct {
	Ref string
	Pkg string
	Def TriggerDef
}

// LoadDefs reads the materialized defs. A missing file is an inert engine,
// not an error — same convention as the other materialized-config loaders: a
// workspace with no automation packages simply has nothing to do.
func LoadDefs(path string) (*Defs, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return &Defs{}, nil
		}
		return nil, fmt.Errorf("automation: read defs: %w", err)
	}
	var defs Defs
	if err := json.Unmarshal(raw, &defs); err != nil {
		return nil, fmt.Errorf("automation: parse defs %s: %w", path, err)
	}
	return &defs, nil
}

func splitRef(ref string) (pkg, id string, ok bool) {
	i := strings.IndexByte(ref, ':')
	if i <= 0 || i == len(ref)-1 {
		return "", "", false
	}
	return ref[:i], ref[i+1:], true
}

func (d *Defs) Trigger(ref string) (TriggerDef, string, bool) {
	pkg, id, ok := splitRef(ref)
	if !ok {
		return TriggerDef{}, "", false
	}
	for _, p := range d.Packages {
		if p.Slug != pkg {
			continue
		}
		for _, t := range p.Triggers {
			if t.ID == id {
				return t, p.Slug, true
			}
		}
	}
	return TriggerDef{}, "", false
}

func (d *Defs) Action(ref string) (ActionDef, string, bool) {
	pkg, id, ok := splitRef(ref)
	if !ok {
		return ActionDef{}, "", false
	}
	for _, p := range d.Packages {
		if p.Slug != pkg {
			continue
		}
		for _, a := range p.Actions {
			if a.ID == id {
				return a, p.Slug, true
			}
		}
	}
	return ActionDef{}, "", false
}

// ActionRefs lists every declared action ref ("<pkg>:<id>"), sorted.
func (d *Defs) ActionRefs() []string {
	var out []string
	for _, p := range d.Packages {
		for _, a := range p.Actions {
			out = append(out, p.Slug+":"+a.ID)
		}
	}
	sort.Strings(out)
	return out
}

func (d *Defs) TriggersFor(collection, op string) []QualifiedTrigger {
	var out []QualifiedTrigger
	for _, p := range d.Packages {
		for _, t := range p.Triggers {
			if t.Synthetic == "" && t.Collection == collection && t.On == op {
				out = append(out, QualifiedTrigger{Ref: p.Slug + ":" + t.ID, Pkg: p.Slug, Def: t})
			}
		}
	}
	return out
}

var defsKey = appstate.NewKey[*Defs]("automation.defs")

// RecipientParams returns the keys of an action's params that name who a
// message goes to (ParamDef.Recipient), as app's engine declares them; none
// when the action or the engine is unknown.
func RecipientParams(app core.App, ref string) []string {
	defs, ok := defsKey.GetOk(app)
	if !ok || defs == nil {
		return nil
	}
	action, _, ok := defs.Action(ref)
	if !ok {
		return nil
	}
	var keys []string
	for _, p := range action.Params {
		if p.Recipient {
			keys = append(keys, p.Key)
		}
	}
	return keys
}
