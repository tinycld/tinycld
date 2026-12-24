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
    type FormValues,
} from '@tinycld/core/shared/lib/forms/logic'
import {
    isWrongHidden,
    prepareValues,
    withoutHiddenWrongValues,
} from '@tinycld/core/shared/lib/forms/values'

export interface RuledForm {
    def: FormDefinition
    host: FormHostDef
    ctx: EvalContext
}

/** What a public page keeps between the acts of the visitor. */
export interface Kept {
    /** The values that are not in the form, because a rule hides their field or took them out of its options. */
    aside: Map<string, unknown>
    /** What a rule set in a field with Hidden on. It replaces the default of the owner. */
    setByRule: Map<string, unknown>
}

/**
 * Where the form is, which says what it sends of the values that are not shown. A public page sends none that a rule
 * hides, and `kept` has them. The form of a record leaves out only a wrong one (`isWrongHidden`), so the server has the
 * `stored` value there. A new record has none, only its tables with no rows (`emptyTablesOf`).
 */
export type HiddenValues =
    | { isPublic: true; kept: Kept }
    | { isPublic: false; stored: Readonly<FormValues> }

export const newPublic = () =>
    ({ isPublic: true, kept: { aside: new Map(), setByRule: new Map() } }) as const

/** The next value of a field. */
interface Change {
    value: unknown
}

const isBlank = (value: unknown) => value === null || value === undefined

const isComputed = (host: FormHostDef, field: FormField) =>
    field.kind === 'computed' ||
    (field.kind === 'builtin' && findBuiltin(host, field.key)?.kind === 'computed')

/**
 * The fields that each field reads: a computed value its operands, any other field the conditions that show or hide it.
 * The value of a choice list that is not shown also depends on its options.
 */
export function ruleReads({ def, host }: Omit<RuledForm, 'ctx'>): Map<string, Set<string>> {
    const reads = new Map(def.fields.map(f => [f.key as string, new Set<string>()]))
    for (const rule of def.rules) {
        for (const action of rule.actions) {
            if (action.action === 'set_options')
                for (const condition of rule.when) reads.get(action.field)?.add(condition.field)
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
 * The values that the server will read, and the state of the form with them. On a public page, a value that a rule hides
 * goes to `kept.aside`, and it comes back when its field shows again. In the form of a record, a wrong value that is not
 * sent becomes the stored one.
 *
 * One field changes at a time, in reading order: a field is then decided after all that it reads, and never on a value
 * that is about to go. Rules that go round could change a field for ever. So this ends because each value comes back at
 * most one time, and a value can go only when it is there.
 */
export function settleHidden(form: RuledForm, start: FormValues, mode: HiddenValues) {
    const { def, host, ctx } = form
    const stateOf = (values: FormValues) => evaluate(def, prepareValues(def, host, values), ctx)
    let values = start
    let state = stateOf(values)
    if (def.rules.length === 0) return { values, state }

    const defaults = applyDefaults(def, ctx)
    const reads = ruleReads(form)
    const fields = inReadingOrder(form, reads).filter(f => !isComputed(host, f))
    // The state changes only with a field that something reads, so a page with many fields goes in one evaluation
    const isRead = new Set(def.rules.flatMap(r => r.when.map(c => c.field as string)))
    for (const keys of reads.values()) for (const key of keys) isRead.add(key)
    const cameBack = new Set<string>()

    /** The next value of a field of a record, or null when it stays. */
    const recordChange = (field: FormField, stored: Readonly<FormValues>): Change | null => {
        const value = values[field.key]
        const old = stored[field.key]
        if (state.fields[field.key]?.visible || sameValue(value, old)) return null
        return isWrongHidden(host, field, state, value, old) ? { value: old ?? null } : null
    }
    /**
     * A field with Hidden on that is not shown holds the value of the owner, so that no text of the visitor stays in it
     * when a rule hides it again. It is empty while its options do not have that value.
     */
    const ownerChange = (field: FormField, { aside, setByRule }: Kept): Change | null => {
        const { key } = field
        const owner = (setByRule.has(key) ? setByRule.get(key) : defaults[key]) ?? null
        const isRefused = isWrongHidden(host, field, state, owner)
        const next = isRefused || cameBack.has(key) ? null : owner
        const value = values[key] ?? null
        if (sameValue(value, owner) && !isRefused) return null
        if (isRefused) aside.set(key, owner)
        else aside.delete(key)
        if (sameValue(value, next)) return null
        if (next !== null) cameBack.add(key)
        return { value: next }
    }
    const publicChange = (field: FormField, kept: Kept): Change | null => {
        const { key } = field
        const value = values[key]
        if (!state.fields[key]?.visible) {
            if (field.hidden) return ownerChange(field, kept)
            if (isBlank(value)) return null
            kept.aside.set(key, value)
            return { value: null }
        }
        if (!isBlank(value) || cameBack.has(key) || !kept.aside.has(key)) return null
        const back = kept.aside.get(key)
        if (field.hidden && isWrongHidden(host, field, state, back)) return null
        cameBack.add(key)
        kept.aside.delete(key)
        return { value: back }
    }
    const changeOf = (field: FormField) =>
        mode.isPublic ? publicChange(field, mode.kept) : recordChange(field, mode.stored)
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

/** The state of the form of a record, and what a save sends of its values. `stored` is as in `HiddenValues`. */
export function settleRecord(form: RuledForm, values: FormValues, stored: Readonly<FormValues>) {
    const { def, host } = form
    const { values: settled, state } = settleHidden(form, values, { isPublic: false, stored })
    // A choice can take its own value out of its options. Without that value it is an option again, so the state alone
    // does not say that it was left out
    const isLeftOut = ({ key }: FormField) =>
        !state.fields[key]?.visible && !sameValue(settled[key], values[key])
    const leftOut = def.fields.filter(isLeftOut)
    /** `draft` has the same values, maybe in the form that a save gives them. */
    const sentOf = (draft: FormValues): FormValues => {
        const sent = withoutHiddenWrongValues(def, host, state, draft, stored)
        for (const { key } of leftOut) delete sent[key]
        return sent
    }
    return { state, sentOf }
}

/** The first values of a public page. The renderer finds the values that a rule hides by itself. */
export const firstPublicValues = (form: RuledForm): FormValues =>
    settleHidden(form, applyDefaults(form.def, form.ctx), newPublic()).values

/**
 * The values after an act of the user: each rule that the act makes active sets its values. `active` has the rules that
 * were active before the act.
 *
 * The hidden values settle before each group of rules that acts, so a value can come back one time for each group. It
 * ends: a rule acts one time for each act, also when two work against each other, so the groups are not more than the
 * rules, and `settleHidden` ends for each group.
 */
export function applyAct(
    form: RuledForm,
    start: FormValues,
    mode: HiddenValues,
    active: ReadonlySet<string>
) {
    const { def } = form
    const isHidden = new Set(def.fields.filter(f => f.hidden).map(f => f.key as string))
    const written = new Set<string>()
    const done = new Set<string>()
    let values = start
    let before = active
    for (;;) {
        // The form of a record keeps what the user typed: only a public page empties a field
        const settled = settleHidden(form, values, mode)
        if (mode.isPublic) values = settled.values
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
                if (mode.isPublic) {
                    if (isHidden.has(a.field)) mode.kept.setByRule.set(a.field, value)
                    mode.kept.aside.delete(a.field)
                }
                values[a.field] = value
                written.add(a.field)
            }
        }
    }
}
