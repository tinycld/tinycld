import { cutValue } from '@tinycld/core/server/internal/audit/cut'

type Values = Readonly<Record<string, unknown>>

const REDACTED = '[redacted]'

const UNCOUNTED = new Set(['id', 'created', 'updated'])

// Ferrobase adds fields such as `_version`. The name of a field of a schema cannot start with `_`.
const isCounted = (name: string) => !UNCOUNTED.has(name) && !name.startsWith('_')

/** The same JSON value: the order of the keys of an object does not count. */
export function isSame(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
        // By index: the names of the elements of a long list take much of the time of a hook
        return a.every((value, index) => isSame(value, b[index]))
    }
    const left = a as Values
    const right = b as Values
    const names = Object.keys(left)
    return (
        names.length === Object.keys(right).length &&
        names.every(name => Object.hasOwn(right, name) && isSame(left[name], right[name]))
    )
}

/**
 * The fields with another value in `record` than in `old`. A field of `redact` shows only that it changed. A long value
 * is cut after the comparison, so a change behind the cut counts too.
 */
export function diffOf(
    old: Values,
    record: Values,
    redact: readonly string[],
    jsonFields: readonly string[] = []
) {
    const diff: Record<string, { before: unknown; after: unknown; redacted?: true }> = {}
    for (const name of new Set([...Object.keys(old), ...Object.keys(record)])) {
        const before = old[name] ?? null
        const after = record[name] ?? null
        if (!isCounted(name) || isSame(before, after)) continue
        const isJson = jsonFields.includes(name)
        diff[name] = redact.includes(name)
            ? { before: REDACTED, after: REDACTED, redacted: true }
            : { before: cutValue(before, isJson), after: cutValue(after, isJson) }
    }
    return diff
}

/** The values of a deleted record. A long one is cut. */
export function snapshotOf(
    record: Values,
    redact: readonly string[],
    jsonFields: readonly string[] = []
): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(record)
            .filter(([name]) => isCounted(name))
            .map(([name, value]) => [
                name,
                redact.includes(name) ? REDACTED : cutValue(value, jsonFields.includes(name)),
            ])
    )
}
