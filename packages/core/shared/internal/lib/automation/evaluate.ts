import type { conditionsAstSchema } from '@tinycld/core/shared/internal/lib/automation/schemas'
import type { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type { FieldType } from '@tinycld/core/shared/lib/automation/types'

export type ConditionsAst = z.infer<typeof conditionsAstSchema>
type Condition = ConditionsAst['groups'][number]['conditions'][number]

/**
 * The fields that a rule can read, with the values of one record. A date is in
 * milliseconds since 1970 UTC, and an empty field is null.
 */
export type ExposedFields = ReadonlyMap<string, { type: FieldType; value: unknown }>

const DAY_MS = 86_400_000

/** `isLate` said that the evaluation must stop. There is no answer then: the record can match or not. */
export class TooSlowError extends Error {
    override name = 'TooSlowError'
}

/** The texts of one record in lower case, by the key of the field, each with the value that it is made of. */
export type FoldedTexts = Map<string, { value: unknown; text: string }>

/** What the search in a text needs. */
interface TextSearch {
    foldedOf: (key: string) => string
    /** Throws when the evaluation must stop. */
    checkTime: () => void
}

/**
 * Whether the record matches. `fields` is null when the run has no record
 * (a schedule, "Run now"): then only a rule with no groups matches.
 *
 * `isLate` is asked before each condition and during the search of a long text. When it says yes, the evaluation throws
 * a `TooSlowError`.
 *
 * Give the same `made` for each rule of one record, so that they share the texts in lower case.
 */
export function evaluateConditions(
    ast: ConditionsAst,
    fields: ExposedFields | null,
    now: number,
    isLate: () => boolean = () => false,
    made: FoldedTexts = new Map()
): boolean {
    if (ast.groups.length === 0) return true
    if (!fields) return false
    const checkTime = () => {
        if (isLate()) throw new TooSlowError()
    }
    const search = { foldedOf: foldedTexts(fields, made), checkTime }
    return combine(
        ast.match,
        ast.groups,
        group =>
            group.conditions.length === 0 ||
            combine(group.match, group.conditions, condition => {
                checkTime()
                return holds(condition, fields, search, now)
            })
    )
}

const PIECE = 16 * 1024

/** `includes`, in pieces that overlap: nothing can stop one search, and it can take seconds in a very long text. */
function includesText(text: string, want: string, checkTime: () => void): boolean {
    for (let start = 0; start === 0 || start < text.length; start += PIECE) {
        if (start > 0) checkTime()
        if (text.slice(start, start + PIECE + want.length).includes(want)) return true
    }
    return false
}

/**
 * The text of a field in lower case. It makes it one time for all that share `made`: that takes most of the time of a
 * condition on a long text, and many conditions can ask for it. A field with another value gets another text.
 */
function foldedTexts(fields: ExposedFields, made: FoldedTexts) {
    return (key: string) => {
        const value = fields.get(key)?.value ?? null
        const known = made.get(key)
        if (known !== undefined && known.value === value) return known.text
        const lower = fold(value)
        // A text that is in lower case already needs no second copy in the memory
        const text = lower === value ? value : lower
        made.set(key, { value, text })
        return text
    }
}

function combine<T>(match: 'all' | 'any', items: T[], test: (item: T) => boolean): boolean {
    return match === 'any' ? items.some(test) : items.every(test)
}

function holds(
    condition: Condition,
    fields: ExposedFields,
    { foldedOf, checkTime }: TextSearch,
    now: number
): boolean {
    const field = fields.get(condition.field)
    // Also for is_empty and the negative operators: a match or no match on a
    // field that the rule cannot read would tell its value
    if (!field) return false
    const have = field.value ?? null
    const { op, value: want } = condition
    if (op === 'is_true') return have === true
    if (op === 'is_false') return have === false || have === null
    if (op === 'is_empty') return valuesOf(have).length === 0
    // A stored condition that has lost its value must not match each record
    // Also null, a list or an object: not each caller reads the stored rule with its schema
    if (typeof want !== 'string' && typeof want !== 'number' && typeof want !== 'boolean') {
        return false
    }
    switch (op) {
        case 'contains':
            return includesText(foldedOf(condition.field), fold(want), checkTime)
        case 'not_contains':
            return !includesText(foldedOf(condition.field), fold(want), checkTime)
        case 'equals':
            return foldedOf(condition.field) === fold(want)
        case 'starts_with':
            return foldedOf(condition.field).startsWith(fold(want))
        case 'is':
            return valuesOf(have).includes(textOf(want))
        case 'is_not':
            return !valuesOf(have).includes(textOf(want))
        case 'eq':
        case 'neq':
        case 'gt':
        case 'lt':
            return compareNumber(op, have, numberOf(want))
        case 'before':
        case 'after': {
            const at = dateOf(want)
            if (typeof have !== 'number' || at === null) return false
            return op === 'before' ? have < at : have > at
        }
        case 'within_last_days': {
            const days = numberOf(want)
            if (typeof have !== 'number' || days === null) return false
            // A time in the future is not in the last days
            return have <= now && have > now - days * DAY_MS
        }
        default:
            // A rule can be newer than this code
            return false
    }
}

function textOf(value: unknown): string {
    if (value === null) return ''
    return Array.isArray(value) ? value.join(',') : String(value)
}

function fold(value: unknown): string {
    return textOf(value).toLowerCase()
}

function valuesOf(value: unknown): string[] {
    const list = Array.isArray(value) ? value : [value]
    return list.map(textOf).filter(text => text !== '')
}

// `Number` alone also reads '', ' 5' and '0x5', which no person means as a number
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

/** The number that a stored value gives, or null. */
export function numberOf(value: unknown): number | null {
    const isNumber = typeof value === 'number' || (typeof value === 'string' && DECIMAL.test(value))
    const number = isNumber ? Number(value) : Number.NaN
    return Number.isFinite(number) ? number : null
}

function compareNumber(
    op: 'eq' | 'neq' | 'gt' | 'lt',
    have: unknown,
    want: number | null
): boolean {
    if (want === null) return false
    // An empty field is not zero: it is only different from each number
    if (have === null) return op === 'neq'
    if (typeof have !== 'number') return false
    if (op === 'eq') return have === want
    if (op === 'neq') return have !== want
    return op === 'gt' ? have > want : have < want
}

// A date of the rule builder (2026-08-11, the start of that day in UTC), or a
// time with its zone, which a rule made by a program can have
const DATE =
    /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d)(?:\.(\d+))?(?:Z|([+-])(\d\d):(\d\d)))?$/

/** The time that a stored value gives, or null. */
export function dateOf(value: unknown): number | null {
    const found = typeof value === 'string' ? DATE.exec(value) : null
    if (!found) return null
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = found
    const [fraction = '', sign, zoneHours = '0', zoneMinutes = '0'] = found.slice(7)
    const parts = [year, month, day, hour, minute, second].map(Number)
    const [y = 0, m = 0, d = 0, h = 0, min = 0, s = 0] = parts
    const time = new Date(Date.UTC(y, m - 1, d, h, min, s))
    const read = [
        time.getUTCFullYear(),
        time.getUTCMonth() + 1,
        time.getUTCDate(),
        time.getUTCHours(),
        time.getUTCMinutes(),
        time.getUTCSeconds(),
    ]
    // `Date.UTC` moves the 30th of February to March
    if (read.some((part, index) => part !== parts[index])) return null
    const zone = (Number(zoneHours) * 60 + Number(zoneMinutes)) * 60_000
    const millis = Number(fraction.slice(0, 3).padEnd(3, '0'))
    return time.getTime() + millis + (sign === '-' ? zone : -zone)
}
