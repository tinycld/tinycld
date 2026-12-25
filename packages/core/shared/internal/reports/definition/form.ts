import type { z } from 'zod'
import { Problems, type Refusal } from './problems'
import { CURRENT_VERSION, type ReportSpec, reportSpecSchema } from './schema'

// The form of a definition. The input comes from a user, so it can be 128 KiB of nested lists. zod goes down by recursion,
// so a walk with its own stack looks at the depth first.

/** A formula has at most 32 levels. Each level is an object in a list, below at most 12 levels of other parts. */
const MOST_DEPTH = 80
const TOO_DEEP = 'a formula has at most 32 levels and 1000 nodes'
const TOO_LARGE = 'this number is too large'

type Parts = Record<string, unknown> | unknown[]
type Path = readonly (string | number)[]

const isParts = (value: unknown): value is Parts => typeof value === 'object' && value !== null

/** The objects whose keys are ids of the definition: the cells by column, and the values of a drill by group and param. */
const BY_ID = [
    /^layout\.\d+\.cells$/,
    /^groups\.\d+\.opening\.cells$/,
    /^display\.columns$/,
    /^columns\.\d+\.drill\.(levels|levels\.[^.]*|pivotCells)$/,
]

/** `null` is a value in a formula that gives null, and in the key of a layout section for the blank group. */
function isNullValue(path: Path, key: string): boolean {
    if (key === 'key') return path.length === 2 && path[0] === 'layout'
    return key === 'value' && (path.length > 5 || !BY_ID.some(form => form.test(path.join('.'))))
}

const DRILL_RANGE =
    /^(columns\.\d+\.drill\.(?:levels\.[^.]*|pivotCells)\.[^.]*)\.range\.(from|to)(?=\.|$)/

/** The later checks name the days of a drill's range without `range`, so one part has one path. */
const pathOf = (path: Path) => path.join('.').replace(DRILL_RANGE, '$1.$2') || 'spec'

/** The formula that a path goes into: the parts below its first operands, condition or read value are its own. */
function formulaPath(path: Path): string {
    const inside = path.findIndex(part => part === 'args' || part === 'where')
    return pathOf(inside > 0 ? path.slice(0, inside) : path.slice(0, 1))
}

/**
 * A copy of the definition without its `null` parts, which say the same as no part. The list of the parts that wait is not
 * the call stack, so no input overflows it.
 */
function withoutNulls(input: Parts, problems: Problems): unknown {
    const root: Parts = Array.isArray(input) ? [] : {}
    const waiting: { from: Parts; to: Parts; path: Path }[] = [{ from: input, to: root, path: [] }]
    for (let next = waiting.pop(); next; next = waiting.pop()) {
        const { from, to, path } = next
        if (path.length > MOST_DEPTH) {
            problems.bad(formulaPath(path), TOO_DEEP)
            return
        }
        const copy = (value: unknown, part: string | number) => {
            // `JSON.parse` reads 1e999 as Infinity, which no answer and no SQL can hold
            if (typeof value === 'number' && !Number.isFinite(value)) {
                problems.bad(pathOf([...path, part]), TOO_LARGE)
            }
            if (!isParts(value)) return value
            const child: Parts = Array.isArray(value) ? [] : {}
            waiting.push({ from: value, to: child, path: [...path, part] })
            return child
        }
        if (Array.isArray(from)) {
            if (!Array.isArray(to)) continue
            for (const [i, value] of from.entries()) to.push(copy(value, i))
            continue
        }
        if (Array.isArray(to)) continue
        for (const [key, value] of Object.entries(from)) {
            // An object cannot hold this key as data
            if (key === '__proto__') problems.bad(pathOf([...path, key]), noPart(key))
            else if (value !== undefined && (value !== null || isNullValue(path, key))) {
                to[key] = copy(value, key)
            }
        }
    }
    return root
}

const noPart = (key: string) => `a report has no part "${key}" here`

const WORDS: Record<string, string> = {
    string: 'a text',
    number: 'a number',
    int: 'a whole number',
    boolean: 'true or false',
    array: 'a list',
    object: 'an object',
    record: 'an object',
}

function messageOf(issue: z.core.$ZodIssue): string {
    // The schema gives its own text to each limit but the one of a whole number
    if (issue.code === 'too_big' && issue.message.startsWith('Too big')) return TOO_LARGE
    if (issue.code === 'too_small' && issue.message.startsWith('Too small')) {
        return 'this number is too small'
    }
    if (issue.code !== 'invalid_type') return issue.message
    if (issue.message !== '' && !issue.message.startsWith('Invalid input')) return issue.message
    return `this part is ${WORDS[issue.expected] ?? issue.expected}`
}

function addIssue(issue: z.core.$ZodIssue, problems: Problems) {
    const path = issue.path.map(String)
    if (issue.code === 'unrecognized_keys') {
        for (const key of issue.keys) problems.bad(pathOf([...path, key]), noPart(key))
        return
    }
    problems.bad(pathOf(path), messageOf(issue))
}

/** A definition with the correct form. Only `loadSpec` says if its parts agree, and if its sources exist. */
export function readForm(input: unknown): { spec: ReportSpec } | { refusal: Refusal } {
    const problems = new Problems()
    const refused = () => {
        const refusal = problems.refusal()
        if (!refusal) throw new Error('a definition was refused with no problem')
        return { refusal }
    }
    if (!isParts(input) || Array.isArray(input)) {
        problems.bad('spec', 'the definition of a report is an object')
        return refused()
    }
    // The other parts of another version have other rules, so nothing more is true to say about them
    if (input.version !== CURRENT_VERSION) {
        problems.bad('version', `version must be ${CURRENT_VERSION}`)
        return refused()
    }
    const copy = withoutNulls(input, problems)
    if (problems.refusal()) return refused()
    const parsed = reportSpecSchema.safeParse(copy)
    if (parsed.success) return { spec: parsed.data }
    for (const issue of parsed.error.issues) addIssue(issue, problems)
    return refused()
}
