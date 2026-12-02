// tinycld/core/server/automation/template.go
package automation

import (
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

var placeholderRe = regexp.MustCompile(`\{\{\s*((?:fields\.)?[a-zA-Z0-9_]+)\s*\}\}`)

// exposedFields returns the set of field keys rule templates/conditions may
// see for this trigger: the declared allowlist, or (when the declaration
// omitted fields) every non-system column plus created/updated — mirroring
// the Phase 1 contract ("fields omitted = expose every schema column").
// System and hidden fields are never exposed, except autodate timestamps
// (created/updated) which are always safe to expose.
func exposedFields(record *core.Record, trigger TriggerDef) map[string]bool {
	out := map[string]bool{}
	col := record.Collection()
	if len(trigger.Fields) > 0 {
		// Curated allowlist: filter out system/hidden fields even if explicitly named,
		// but allow autodate timestamps.
		for _, f := range trigger.Fields {
			field := col.Fields.GetByName(f.Key)
			if field == nil {
				continue
			}
			if field.GetHidden() {
				continue
			}
			if field.GetSystem() {
				if _, isAutodate := field.(*core.AutodateField); !isAutodate {
					continue
				}
			}
			out[f.Key] = true
		}
		return out
	}
	// Open trigger: expose all non-system, non-hidden columns, plus autodate timestamps.
	for _, field := range col.Fields {
		name := field.GetName()
		if name == "id" || strings.HasPrefix(name, "_") || field.GetHidden() {
			continue
		}
		if field.GetSystem() {
			if _, isAutodate := field.(*core.AutodateField); !isAutodate {
				continue
			}
		}
		out[name] = true
	}
	return out
}

// SubstituteTemplates fills {{field}} placeholders from the trigger record.
// Non-exposed and unknown fields become empty strings: a template must never
// leak a column the trigger's declaration curated away. A relation field
// renders the name of each record it points at (record_labels.go), because a
// record id means nothing in a notification or an email.
func SubstituteTemplates(s string, record *core.Record, trigger TriggerDef, env TemplateEnv) string {
	if record == nil || !strings.Contains(s, "{{") {
		return s
	}
	exposed := exposedFields(record, trigger)
	namer := &recordNamer{env: env}
	escape := func(v string) string {
		if env.Escape == nil || v == "" {
			return v
		}
		return env.Escape(v)
	}
	return placeholderRe.ReplaceAllStringFunc(s, func(m string) string {
		key := placeholderRe.FindStringSubmatch(m)[1]
		if strings.HasPrefix(key, DynamicPrefix) {
			v, ok := env.Dynamic[key]
			if !ok {
				return ""
			}
			return escape(normalize(v))
		}
		if !exposed[key] {
			return ""
		}
		if field, ok := record.Collection().Fields.GetByName(key).(*core.RelationField); ok {
			return escape(namer.relationText(field, record))
		}
		if markdownField(trigger, key) {
			return normalize(record.Get(key))
		}
		return escape(normalize(record.Get(key)))
	})
}

func markdownField(trigger TriggerDef, key string) bool {
	for _, f := range trigger.Fields {
		if f.Key == key {
			return f.Markdown
		}
	}
	return false
}
