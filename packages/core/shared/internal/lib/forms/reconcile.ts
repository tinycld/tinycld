import {
    type FormDefinition,
    type FormField,
    type FormRule,
    OPERATORS_BY_KIND,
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
function addedBuiltins(definition: FormDefinition, host: FormHostDef): FormField[] {
    const present = new Set(definition.fields.map(f => f.key))
    const page = definition.pages[0]?.key ?? 'main'
    return defaultDefinitionFor(host)
        .fields.filter(f => !present.has(f.key))
        .map(f => ({ ...f, page, width: 'full' }))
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
 */
export function reconcileDefinition(definition: FormDefinition, host: FormHostDef): FormDefinition {
    const gone = new Set(
        definition.fields
            .filter(f => f.kind === 'builtin' && !findBuiltin(host, f.key))
            .map(f => f.key)
    )
    const fields = [
        ...definition.fields.filter(f => !gone.has(f.key)),
        ...addedBuiltins(definition, host),
    ]
    const builtins = new Set(fields.filter(f => f.kind === 'builtin').map(f => f.key))
    const rules = rulesWithout(definition.rules, gone).filter(
        rule => !hasStaleOperator(rule, builtins, host)
    )

    const isSame =
        gone.size === 0 &&
        fields.length === definition.fields.length &&
        rules.length === definition.rules.length
    if (isSame) return definition

    return {
        ...definition,
        fields,
        rules,
        defaults: Object.fromEntries(
            Object.entries(definition.defaults).filter(([key]) => !gone.has(key))
        ),
        submit: { required: definition.submit.required.filter(key => !gone.has(key)) },
    }
}
