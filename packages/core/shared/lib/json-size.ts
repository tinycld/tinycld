const isParent = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

/**
 * Whether the JSON text of `value` has more than `maxBytes` bytes. It stops when the parts that it counted pass the limit,
 * so the rest of a large value costs nothing. Only one object with very many keys still costs a list of its keys. `value`
 * comes from JSON: a member that is `undefined` counts here, and the JSON text leaves it out.
 */
export function isJsonLarger(value: unknown, maxBytes: number): boolean {
    // Each part counts with the fewest bytes that it can have. With no recursion: a list can be very deep.
    let least = 0
    const open = [value]
    while (open.length > 0) {
        const part = open.pop()
        if (Array.isArray(part)) {
            // The brackets and the commas. Each item has one byte or more, so a long list stops here
            least += part.length + 1
            if (least + part.length > maxBytes) return true
            for (const item of part) open.push(item)
        } else if (isParent(part)) {
            // Not `Object.entries`: it makes a list for each key before the count can stop
            const keys = Object.keys(part)
            // The braces, and for each key its quotes, colon and comma
            least += 1 + 4 * keys.length
            if (least + keys.length > maxBytes) return true
            for (const key of keys) {
                least += key.length
                open.push(part[key])
            }
        } else {
            least += typeof part === 'string' ? part.length + 2 : 1
        }
        if (least > maxBytes) return true
    }
    return new TextEncoder().encode(JSON.stringify(value ?? null)).byteLength > maxBytes
}
