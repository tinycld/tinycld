/** Plain objects with their keys sorted, so the comparison below ignores key order. */
function withSortedKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(withSortedKeys)
    if (value === null || typeof value !== 'object') return value
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return value
    const record = value as Record<string, unknown>
    return Object.fromEntries(
        Object.keys(record)
            .sort()
            .map(key => [key, withSortedKeys(record[key])])
    )
}

/**
 * True when both hold the same. Core builds a table row id first (`newTableRow`) and a host's live row id last
 * (`tableRowsOf`), so the order of the keys does not count.
 */
export const sameValue = (a: unknown, b: unknown): boolean =>
    a === b || JSON.stringify(withSortedKeys(a)) === JSON.stringify(withSortedKeys(b))
