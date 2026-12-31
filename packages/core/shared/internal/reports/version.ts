// The version of what a person edits in a saved report. Ferrobase has no condition on an update of a client, so the
// builder sends the version that it began with as a negative `updated`, and the server refuses the save when the stored
// report has another one. The sign is free, because the server always sets `updated` itself. The version is of the
// content, so a publish or a share does not change it.

/** For `JSON.stringify`: the order of the keys does not count. */
export const sortedKeys = (_key: string, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
}

export interface ReportContent {
    title?: string | null
    description?: string | null
    /** The definition as it is stored, not as a reader of it sees it. */
    spec?: unknown
}

/** A positive number: a 32-bit hash (FNV-1a) of the content. */
export function contentVersion({ title, description, spec }: ReportContent): number {
    // The server trims a title
    const content = [(title ?? '').trim(), description ?? '', spec ?? null]
    const text = JSON.stringify(content, sortedKeys)
    let hash = 0x811c9dc5
    for (let at = 0; at < text.length; at += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193)
    }
    return (hash >>> 0) + 1
}
