// What a value must be for its field. The server refuses a record with these checks, and a definition with them for the
// values that its owner gives, so that no owner saves a value that each record is then refused for.
import { DATE_RE } from '@tinycld/core/shared/internal/lib/forms/date-value'
import type { CustomField } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { grouped } from '@tinycld/core/shared/internal/lib/forms/messages'

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the check of a value needs from a custom field, a column of a table or a text built-in. */
export interface ValueSpec {
    kind: CustomField['kind']
    label: string
    maxLength?: number
    min?: number
    max?: number
    multiple?: boolean
    options?: readonly { value: string }[]
}

/**
 * The limit of a text and a long text with no `maxLength`. A definition cannot give a larger one.
 *
 * An interim limit, as those of `record-size.ts`: raise or remove it with G120 and G123 of Ferrobase.
 */
export const TEXT_DEFAULT_MAX = 10_000

/**
 * By characters, as `[...text]` counts them. A character has one or two UTF-16 units, so the list is made only of a
 * short text: of a large one it fills the memory of a route.
 */
export const isLongerThan = (text: string, max: number) =>
    text.length > max && (text.length > 2 * max || [...text].length > max)

export const tooLongText = (label: string, max: number) =>
    `${label} is too long: at most ${grouped(max)} ${max === 1 ? 'character' : 'characters'}`

function lengthProblem(label: string, value: unknown, max: number | undefined) {
    if (typeof value !== 'string') return `${label} must be text`
    return max !== undefined && isLongerThan(value, max) ? tooLongText(label, max) : null
}

/** For a text with a limit of its own only: a rich text, a markdown text and a built-in. */
export const textProblem = ({ label, maxLength }: ValueSpec, value: unknown) =>
    lengthProblem(label, value, maxLength)

const plainTextProblem = ({ label, maxLength }: ValueSpec, value: unknown) =>
    lengthProblem(label, value, maxLength ?? TEXT_DEFAULT_MAX)

type Options = NonNullable<ValueSpec['options']>
const valuesOfOptions = new WeakMap<Options, ReadonlySet<unknown>>()

/** One set for one list: the check of a definition asks for one long list with each value that a rule sets. */
function valuesOf(options: Options): ReadonlySet<unknown> {
    let values = valuesOfOptions.get(options)
    if (values === undefined) {
        values = new Set(options.map(option => option.value))
        valuesOfOptions.set(options, values)
    }
    return values
}

function selectProblem({ label, multiple, options = [] }: ValueSpec, value: unknown) {
    const allowed = valuesOf(options)
    if (!multiple) return allowed.has(value) ? null : `${label} is not one of its options`
    if (!Array.isArray(value)) return `${label} must be a list`
    return value.every(item => allowed.has(item))
        ? null
        : `${label} has a value that is not an option`
}

function personProblem({ label, multiple }: ValueSpec, value: unknown) {
    if (!multiple) return typeof value === 'string' ? null : `${label} must be an id`
    if (!Array.isArray(value)) return `${label} must be a list`
    return value.every(item => typeof item === 'string') ? null : `${label} must be a list of ids`
}

function fileProblem({ label, multiple }: ValueSpec, value: unknown) {
    if (!multiple) return typeof value === 'string' ? null : `${label} must be an id`
    return Array.isArray(value) ? null : `${label} must be a list`
}

function checklistProblem({ label }: ValueSpec, value: unknown) {
    if (!Array.isArray(value)) return `${label} must be a list`
    for (const item of value) {
        if (!isObject(item)) return `${label} has a bad item`
        if (typeof item.id !== 'string') return `${label} has an item without an id`
    }
    return null
}

const numberProblem = ({ label, min, max }: ValueSpec, value: unknown) => {
    if (typeof value !== 'number') return `${label} must be a number`
    if (min !== undefined && value < min) return `${label} is below its minimum`
    if (max !== undefined && value > max) return `${label} is above its maximum`
    return null
}

export const PROBLEM_BY_KIND: Record<
    Exclude<CustomField['kind'], 'table'>,
    (spec: ValueSpec, value: unknown) => string | null
> = {
    text: plainTextProblem,
    textarea: plainTextProblem,
    richtext: textProblem,
    markdown: textProblem,
    number: numberProblem,
    computed: numberProblem,
    select: selectProblem,
    user: personProblem,
    file: fileProblem,
    checklist: checklistProblem,
    date: ({ label }, value) =>
        typeof value === 'string' && DATE_RE.test(value)
            ? null
            : `${label} must be a date (YYYY-MM-DD)`,
    toggle: ({ label }, value) =>
        typeof value === 'boolean' ? null : `${label} must be on or off`,
}
