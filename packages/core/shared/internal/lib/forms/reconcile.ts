import { type ComputeExpr, exprRefs } from '@tinycld/core/shared/internal/lib/forms/expression'
import {
    type FormDefinition,
    type FormField,
    type FormRule,
    OPERATORS_BY_KIND,
    type TableColumn,
} from '@tinycld/core/shared/lib/forms/definition'
import {
    defaultDefinitionFor,
    type FormHostDef,
    findBuiltin,
} from '@tinycld/core/shared/lib/forms/host'

/**
 * A built-in that the host now declares goes at the end, on the first page of the form and at full width. It takes the
 * help text and the narrow width of the layout, but not its page or width: the pages are those of the stored form.
 */
function addedBuiltins(
    pages: FormDefinition['pages'],
    fields: FormField[],
    host: FormHostDef
): FormField[] {
    const present = new Set(fields.map(f => f.key))
    // The default form parses the layout of the host, and the server reads stored forms in a hook with little time
    if (host.builtin.every(b => present.has(b.key))) return []
    const page = pages[0]?.key ?? 'main'
    return defaultDefinitionFor(host)
        .fields.filter(f => !present.has(f.key))
        .map(f => ({ ...f, page, width: 'full' }))
}

/** What is removed: fields by key, and columns of a custom table as `table.column`. */
interface Gone {
    fields: Set<string>
    columns: Set<string>
}

function readsGone(expression: ComputeExpr, gone: Gone): boolean {
    const refs = exprRefs(expression)
    return (
        refs.vars.some(key => gone.fields.has(key)) ||
        refs.aggregates.some(
            a => gone.fields.has(a.table) || gone.columns.has(`${a.table}.${a.column}`)
        )
    )
}

/** A column reads only the columns of its own table, so another name in it can be that of a removed field. */
function keptColumns(table: string, columns: TableColumn[], gone: Gone): TableColumn[] {
    const siblings = new Set(columns.map(c => c.key))
    const isGone = (name: string) =>
        gone.columns.has(`${table}.${name}`) || (!siblings.has(name) && gone.fields.has(name))
    return columns.filter(c => c.kind !== 'computed' || !exprRefs(c.expression).vars.some(isGone))
}

/**
 * The fields without each custom formula that reads what is gone, also through another formula. A stored formula that
 * reads an absent field makes the whole form fail its schema, so the form could not be opened or used. A formula that
 * reads a name that was never a field stays, for the check of the definition to name it.
 */
function withoutBrokenFormulas(fields: FormField[], gone: Gone): FormField[] {
    let kept = fields
    let removed = -1
    while (removed !== gone.fields.size + gone.columns.size) {
        removed = gone.fields.size + gone.columns.size
        kept = kept.flatMap<FormField>(field => {
            if (field.kind === 'computed' && readsGone(field.expression, gone)) {
                gone.fields.add(field.key)
                return []
            }
            if (field.kind !== 'table') return [field]
            const columns = keptColumns(field.key, field.columns, gone)
            if (columns.length === field.columns.length) return [field]
            for (const c of field.columns)
                if (!columns.includes(c)) gone.columns.add(`${field.key}.${c.key}`)
            if (columns.length > 0) return [{ ...field, columns }]
            gone.fields.add(field.key)
            return []
        })
    }
    return kept
}

/**
 * A rule that reads a removed field goes as a whole, because without that condition it fires at other times. An action
 * on a removed field goes, and a rule with no action left goes too.
 */
function rulesWithout(rules: FormRule[], gone: Set<string>): FormRule[] {
    return rules.flatMap(rule => {
        if (rule.when.some(c => gone.has(c.field))) return []
        const actions = rule.actions.filter(a => !('field' in a && a.field && gone.has(a.field)))
        if (actions.length === rule.actions.length) return [rule]
        return actions.length > 0 ? [{ ...rule, actions }] : []
    })
}

/** A package can change the kind of a built-in, and the new kind can refuse the operator of a stored condition. */
function hasStaleOperator(rule: FormRule, builtins: Set<string>, host: FormHostDef): boolean {
    return rule.when.some(c => {
        const builtin = builtins.has(c.field) ? findBuiltin(host, c.field) : undefined
        return builtin !== undefined && !OPERATORS_BY_KIND[builtin.kind]?.includes(c.op)
    })
}

/**
 * Makes a stored definition follow the built-ins that its host declares now, after a package added or removed one or
 * changed its kind. Returns `definition` itself when nothing changes.
 *
 * Three states stay, because the form still opens, the builder names the problem and an admin repairs it: a custom
 * field with the key of a new built-in, a hidden built-in that is now required or locked, and a formula that reads a
 * built-in that is no longer a number.
 */
export function reconcileDefinition(definition: FormDefinition, host: FormHostDef): FormDefinition {
    const gone: Gone = {
        fields: new Set(
            definition.fields
                .filter(f => f.kind === 'builtin' && !findBuiltin(host, f.key))
                .map(f => f.key)
        ),
        columns: new Set(),
    }
    const present = definition.fields.filter(f => !gone.fields.has(f.key))
    // A formula or a column goes only after a built-in went
    const kept = gone.fields.size > 0 ? withoutBrokenFormulas(present, gone) : present
    // A removed formula frees its key for a built-in of the host
    const fields = [...kept, ...addedBuiltins(definition.pages, kept, host)]
    const builtins = new Set(fields.filter(f => f.kind === 'builtin').map(f => f.key))
    const rules = rulesWithout(definition.rules, gone.fields).filter(
        rule => !hasStaleOperator(rule, builtins, host)
    )

    const isSame =
        gone.fields.size === 0 &&
        fields.length === definition.fields.length &&
        rules.length === definition.rules.length
    if (isSame) return definition

    return {
        ...definition,
        fields,
        rules,
        defaults: Object.fromEntries(
            Object.entries(definition.defaults).filter(([key]) => !gone.fields.has(key))
        ),
        submit: { required: definition.submit.required.filter(key => !gone.fields.has(key)) },
    }
}
