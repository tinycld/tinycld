// Random public forms, with a visitor who fills them: what the page says and shows against what the server does.
import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    applyAct,
    newPublic,
    ruleReads,
    settleHidden,
} from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { outgoingValues, sentValues } from '@tinycld/core/shared/internal/lib/web-forms/sent-values'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { applyDefaults, evaluate, type FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { buildSchema, isWrongHidden, prepareValues } from '@tinycld/core/shared/lib/forms/values'

const host = hostDefSchema.parse(CORE_FORM_HOSTS[0])
const ctx = { today: '2026-12-24', userId: '' }
const ACTS = 5

type Random = ReturnType<typeof randomOf>

function randomOf(seed: number) {
    let state = seed
    const below = (n: number) => {
        state = (state * 48271) % 2147483647
        return state % n
    }
    return { below, pick: <T>(list: readonly T[]): T => list[below(list.length)] }
}

const KINDS = ['toggle', 'text', 'number', 'select'] as const
type Kind = (typeof KINDS)[number]
const OPTIONS = ['x', 'y'].map(value => ({ value, label: value }))
/** What a visitor can put in a field, and what an owner can. A cleared number is an empty text. */
const VALUES: Record<Kind, readonly unknown[]> = {
    toggle: [true, false],
    text: ['x', 'y', ''],
    number: [0, 1, 9, ''],
    select: ['x', 'y', null],
}
const OWNER_VALUES: Record<Kind, readonly unknown[]> = {
    ...VALUES,
    number: [0, 9],
    text: ['x', 'y'],
}
const CONDITIONS: Record<Kind, readonly (readonly [string, unknown?])[]> = {
    toggle: [['is_true'], ['is_false']],
    text: [['eq', 'x'], ['neq', 'x'], ['is_empty'], ['not_empty']],
    number: [['gte', 5], ['lt', 5], ['eq', 0], ['is_empty']],
    select: [
        ['is', 'x'],
        ['is_not', 'x'],
        ['is_any_of', ['x']],
    ],
}

function randomForm({ below, pick }: Random): FormDefinition {
    const inputs = ['a', 'b', 'c', 'd', 'e'].map(key => {
        const kind = pick(KINDS)
        return {
            key,
            kind,
            label: key,
            page: pick(['one', 'one', 'two']),
            required: kind !== 'toggle' && below(3) === 0,
            hidden: below(8) === 0,
            ...(kind === 'select' ? { options: OPTIONS } : {}),
        }
    })
    const operands = inputs.filter(f => f.kind === 'number' || f.kind === 'toggle')
    const operand = () => (operands.length === 0 ? 1 : { var: pick(operands).key })
    const total = {
        key: 'total',
        kind: 'computed',
        label: 'total',
        page: 'one',
        expression: { add: [operand(), operand()] },
    }
    const condition = () => {
        const field = pick([...inputs, total])
        const kind = field.kind === 'computed' ? 'number' : (field.kind as Kind)
        const [op, value] = pick(CONDITIONS[kind])
        return { field: field.key, op, ...(value === undefined ? {} : { value }) }
    }
    const action = () => {
        const { key: field, kind } = pick(inputs)
        const type = pick(['hide', 'hide', 'hide', 'show', 'require', 'page', 'set', 'options'])
        if (type === 'page') return { action: 'hide', page: 'two' }
        if (type === 'set') return { action: 'set_value', field, value: pick(OWNER_VALUES[kind]) }
        if (type === 'options' && kind === 'select')
            return { action: 'set_options', field, options: [pick(OPTIONS)] }
        return { action: type === 'options' ? 'require' : type, field }
    }
    const defaults = inputs.filter(() => below(3) === 0)
    return definitionSchema.parse({
        version: 1,
        pages: ['one', 'two'].map(key => ({ key, title: key })),
        fields: [...inputs, total],
        rules: Array.from({ length: 2 + below(3) }, (_, i) => ({
            key: `r${i}`,
            match: pick(['all', 'any']),
            when: Array.from({ length: 1 + below(2) }, condition),
            actions: Array.from({ length: 1 + below(2) }, action),
        })),
        defaults: Object.fromEntries(defaults.map(f => [f.key, pick(OWNER_VALUES[f.kind])])),
    })
}

/** True when a field reads itself, also by way of others or of a value that a rule sets. */
export function goesRound(def: FormDefinition): boolean {
    const reads = ruleReads({ def, host })
    for (const rule of def.rules)
        for (const a of rule.actions)
            if (a.action === 'set_value')
                for (const c of rule.when) reads.get(a.field)?.add(c.field)
    const reaches = (from: string, to: string) => {
        const seen = new Set<string>()
        const visit = (key: string): boolean =>
            [...(reads.get(key) ?? [])].some(read => {
                if (read === to) return true
                if (seen.has(read)) return false
                seen.add(read)
                return visit(read)
            })
        return visit(from)
    }
    return def.fields.some(f => reaches(f.key, f.key))
}

/** What is wrong after an act. */
async function faultsOf(def: FormDefinition, values: FormValues): Promise<string[]> {
    const state = evaluate(def, prepareValues(def, host, values), ctx)
    const answers = outgoingValues(def, host, values, ctx)
    const parsed = buildSchema(def, host, state).safeParse(answers)
    const checked = await checkHostRecord({
        host,
        definition: def,
        siblings: async () => [],
        record: { answers: JSON.parse(JSON.stringify(answers)) },
        old: null,
        client: { oldForm: null },
    })
    const page = parsed.success ? [] : parsed.error.issues.map(i => String(i.path[0]))
    const server = Object.keys(checked.errors).map(path => path.replace('answers.', ''))
    const stored = checked.record.answers as FormValues
    const shown = applyComputed(def, host, sentValues(def, state, values))
    const isLeft = def.fields.some(
        f =>
            f.kind !== 'computed' &&
            !f.hidden &&
            !state.fields[f.key].visible &&
            (values[f.key] ?? null) !== null
    )
    const faults: string[] = []
    if (isLeft) faults.push('a hidden field has a value')
    if (!sameValue([...new Set(page)].sort(), server.sort())) faults.push('another verdict')
    if (shown.total !== stored.total) faults.push('another number')
    if (!sameValue({ ...answers, total: 0 }, { ...stored, total: 0 })) faults.push('another value')
    return faults
}

export interface Fault {
    seed: number
    act: number
    fault: string
    def: FormDefinition
}

export interface ModelResult {
    acts: number
    /** Forms with rules that go round. */
    round: number
    faults: Fault[]
    /** Fields that show while the page keeps their text, by whether the rules of the form go round. */
    keptBack: { round: number; straight: Fault[] }
}

/** Fills `count` random forms, one for each seed from `first`. */
export async function runRuleModel(first: number, count: number): Promise<ModelResult> {
    const result: ModelResult = {
        acts: 0,
        round: 0,
        faults: [],
        keptBack: { round: 0, straight: [] },
    }
    for (let seed = first; seed < first + count; seed++) {
        const random = randomOf(seed * 7919)
        const def = randomForm(random)
        const isRound = goesRound(def)
        if (isRound) result.round += 1
        const form = { def, host, ctx }
        const mode = newPublic()
        const { aside } = mode.kept
        const start = settleHidden(form, applyDefaults(def, ctx), mode)
        let { values, state } = start
        let active: ReadonlySet<string> = new Set(state.activeRules)
        for (let act = 0; act <= ACTS; act++) {
            if (act > 0) {
                const inputs = def.fields.filter(
                    f => f.kind !== 'computed' && state.fields[f.key].visible
                )
                if (inputs.length === 0) break
                const { key, kind } = random.pick(inputs)
                aside.delete(key)
                const typed = { ...values, [key]: random.pick(VALUES[kind as Kind]) }
                const after = applyAct(form, typed, mode, active)
                values = after.values
                active = after.active
                state = evaluate(def, prepareValues(def, host, values), ctx)
            }
            result.acts += 1
            for (const fault of await faultsOf(def, values))
                result.faults.push({ seed, act, fault, def })
            // A choice of the owner that is no option of the moment stays aside also while its field shows
            const back = def.fields.find(
                f =>
                    state.fields[f.key].visible &&
                    aside.has(f.key) &&
                    !isWrongHidden(host, f, state, aside.get(f.key))
            )
            if (back && isRound) result.keptBack.round += 1
            else if (back)
                result.keptBack.straight.push({ seed, act, fault: `${back.key} is empty`, def })
        }
    }
    return result
}
