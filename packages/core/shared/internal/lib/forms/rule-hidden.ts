// A value that a rule hides and that is not sent is empty for the rules too, because the server runs the rules on what it
// gets. One hidden value can show or hide another field, so the rules run again until nothing changes.
import { exprRefs } from '@tinycld/core/shared/internal/lib/forms/expression'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'
import { type FormHostDef, findBuiltin } from '@tinycld/core/shared/lib/forms/host'
import {
    applyDefaults,
    type EvalContext,
    evaluate,
    type FormState,
    type FormValues,
} from '@tinycld/core/shared/lib/forms/logic'
import { isWrongNumber, prepareValues } from '@tinycld/core/shared/lib/forms/values'

export interface RuledForm {
    def: FormDefinition
    host: FormHostDef
    ctx: EvalContext
}

/**
 * What a form does with a value that a rule hides: a `public` page sends none, a form of a new record leaves out a wrong
 * number, and a form of a stored record sends each value.
 */
export type HiddenValues = 'public' | 'create' | 'edit'

/** What a public page keeps between the acts of the visitor. */
export interface Kept {
    /** The values that are not in the form, because a rule hides their field. */
    aside: Map<string, unknown>
    /** What a rule set in a field with Hidden on. It replaces the default of the owner. */
    setByRule: Map<string, unknown>
}

export const newKept = (): Kept => ({ aside: new Map(), setByRule: new Map() })

const isBlank = (value: unknown) => value === null || value === undefined

const isComputed = (host: FormHostDef, field: FormField) =>
    field.kind === 'computed' ||
    (field.kind === 'builtin' && findBuiltin(host, field.key)?.kind === 'computed')

/** The fields that each field reads: a computed value its operands, any other field the conditions that show or hide it. */
export function ruleReads({ def, host }: Omit<RuledForm, 'ctx'>): Map<string, Set<string>> {
    const reads = new Map(def.fields.map(f => [f.key as string, new Set<string>()]))
    for (const rule of def.rules) {
        for (const action of rule.actions) {
            if (action.action !== 'show' && action.action !== 'hide') continue
            const targets = action.page
                ? def.fields.filter(f => f.page === action.page).map(f => f.key as string)
                : [action.field ?? '']
            for (const target of targets)
                for (const condition of rule.when) reads.get(target)?.add(condition.field)
        }
    }
    for (const field of def.fields) {
        if (!isComputed(host, field)) continue
        const expression =
            field.kind === 'computed' ? field.expression : findBuiltin(host, field.key)?.expression
        const refs = expression === undefined ? null : exprRefs(expression)
        const tables = (refs?.aggregates ?? []).map(a => a.table)
        // The rules read a calculated value also while it is hidden, so what hides it does not count
        reads.set(field.key, new Set([...(refs?.vars ?? []), ...tables]))
    }
    return reads
}

/** The fields, each after those that it reads. Rules that go round have no such order: any will do. */
function inReadingOrder(form: RuledForm, reads: Map<string, Set<string>>): FormField[] {
    const byKey = new Map(form.def.fields.map(f => [f.key as string, f]))
    const out = new Set<FormField>()
    const seen = new Set<string>()
    const visit = (key: string) => {
        const field = byKey.get(key)
        if (!field || seen.has(key)) return
        seen.add(key)
        for (const read of reads.get(key) ?? []) visit(read)
        out.add(field)
    }
    for (const field of form.def.fields) visit(field.key)
    return [...out]
}

/**
 * The values with nothing in a field that a rule hides, and the state of the form with them. A value goes to
 * `kept.aside`, and it comes back when its field shows again.
 *
 * One field changes at a time, in reading order: a field is then decided after all that it reads, and never on a value
 * that is about to go. Rules that go round could change a field for ever, so each value comes back at most one time.
 */
export function settleHidden(form: RuledForm, start: FormValues, mode: HiddenValues, kept: Kept) {
    const { def, host, ctx } = form
    const stateOf = (values: FormValues) => evaluate(def, prepareValues(def, host, values), ctx)
    let values = start
    let state = stateOf(values)
    if (mode === 'edit' || def.rules.length === 0) return { values, state }

    const defaults = applyDefaults(def, ctx)
    const reads = ruleReads(form)
    const fields = inReadingOrder(form, reads).filter(f => !isComputed(host, f))
    // The state changes only with a field that something reads, so a page with many fields goes in one evaluation
    const isRead = new Set(def.rules.flatMap(r => r.when.map(c => c.field as string)))
    for (const keys of reads.values()) for (const key of keys) isRead.add(key)
    const cameBack = new Set<string>()

    /** The next value of the field, or null when it stays. */
    const changeOf = (field: FormField): { value: unknown } | null => {
        const { key } = field
        const value = values[key]
        const isShown = state.fields[key]?.visible === true
        if (mode === 'create')
            return isShown || !isWrongNumber(host, field, value) ? null : { value: null }
        if (field.hidden) {
            // It holds the value of the owner, so that no text of the visitor stays in it when a rule hides it again
            if (isShown) return null
            const owner = kept.setByRule.has(key) ? kept.setByRule.get(key) : defaults[key]
            return sameValue(value ?? null, owner ?? null) ? null : { value: owner ?? null }
        }
        if (!isShown) {
            if (isBlank(value)) return null
            kept.aside.set(key, value)
            return { value: null }
        }
        if (!isBlank(value) || cameBack.has(key) || !kept.aside.has(key)) return null
        cameBack.add(key)
        const back = kept.aside.get(key)
        kept.aside.delete(key)
        return { value: back }
    }
    /** Changes the first field that must change, and each one before it that nothing reads. False when none is left. */
    const step = () => {
        for (const field of fields) {
            const change = changeOf(field)
            if (!change) continue
            values = { ...values, [field.key]: change.value }
            if (!isRead.has(field.key)) continue
            state = stateOf(values)
            return true
        }
        return false
    }
    while (step()) {}
    return { values, state }
}

/** The state of the form of a new record, whose write leaves out a wrong number that the user cannot see. */
export const stateOfCreate = (form: RuledForm, values: FormValues): FormState =>
    settleHidden(form, values, 'create', newKept()).state

/** The first values of a public page. The renderer finds the values that a rule hides by itself. */
export const firstPublicValues = (form: RuledForm): FormValues =>
    settleHidden(form, applyDefaults(form.def, form.ctx), 'public', newKept()).values

/**
 * The values after an act of the user: each rule that the act makes active sets its values. A rule acts one time for
 * each act, so two rules that work against each other end. `active` has the rules that were active before the act.
 */
export function applyAct(
    form: RuledForm,
    start: FormValues,
    mode: HiddenValues,
    kept: Kept,
    active: ReadonlySet<string>
) {
    const { def } = form
    const isHidden = new Set(def.fields.filter(f => f.hidden).map(f => f.key as string))
    const written = new Set<string>()
    const done = new Set<string>()
    let values = start
    let before = active
    for (;;) {
        // The values of a new record stay: only a public page empties a field
        const settled = settleHidden(form, values, mode, kept)
        if (mode === 'public') values = settled.values
        const { activeRules, setValues } = settled.state
        const isActive = new Set(activeRules)
        const fresh = def.rules.filter(
            r => isActive.has(r.key) && !before.has(r.key) && !done.has(r.key)
        )
        before = isActive
        if (fresh.length === 0) return { values, written, active: isActive }
        values = { ...values }
        for (const { key, actions } of fresh) {
            done.add(key)
            for (const a of actions) {
                if (a.action !== 'set_value' || !(a.field in setValues)) continue
                const value = setValues[a.field]
                if (isHidden.has(a.field)) kept.setByRule.set(a.field, value)
                kept.aside.delete(a.field)
                values[a.field] = value
                written.add(a.field)
            }
        }
    }
}
