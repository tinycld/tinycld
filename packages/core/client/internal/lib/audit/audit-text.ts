import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'
import { isRecord } from '@tinycld/core/client/lib/errors'

/** `backup.created` as "Backup created". */
export const wordsOf = (name: string) => fieldLabel(name.replaceAll(/[.-]/g, '_'))

/**
 * The address of a collection in plain words: `widgets/parts` as "Widgets: parts". A name of core or of the server stands
 * alone: `core/labels` as "Labels".
 */
export function typeLabel(address: string): string {
    const at = address.indexOf('/')
    if (at === -1) return wordsOf(address)
    const [pkg, name] = [address.slice(0, at), wordsOf(address.slice(at + 1))]
    return pkg === 'core' ? name : `${wordsOf(pkg)}: ${name.toLowerCase()}`
}

/** What the server writes in place of a value that the log must not show. */
const REDACTED = '[redacted]'

/** One value of an entry, as the row shows it. */
export function valueText(value: unknown): string {
    if (value === REDACTED) return 'Hidden'
    if (value === null || value === undefined || value === '') return 'Empty'
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export interface AuditDetail {
    field: string
    /** One value, or the old and the new one of a change. A hidden change has one: "Hidden". */
    values: unknown[]
}

const changeOf = (change: unknown): unknown[] => {
    if (!isRecord(change)) return [change]
    return change.redacted === true ? [REDACTED] : [change.before, change.after]
}

/** The fields that an entry tells of: what changed, what a deleted record had, or the facts of an event. */
export function detailsOf(entry: {
    changes: unknown
    snapshot: unknown
    metadata: unknown
}): AuditDetail[] {
    const { changes, snapshot, metadata } = entry
    const pairs = (part: unknown) => (isRecord(part) ? Object.entries(part) : [])
    return [
        ...pairs(changes).map(([field, change]) => ({ field, values: changeOf(change) })),
        ...[...pairs(snapshot), ...pairs(metadata)].map(([field, value]) => ({
            field,
            values: [value],
        })),
    ]
}

/** The server ignores a word with fewer characters. */
export const SHORTEST_WORD = 3

// The server refuses a text of more than 256 bytes or 16 words. A character has at most 4 bytes, and each word gets two
// quotation marks.
const MOST_CHARACTERS = 50
const MOST_WORDS = 16

/**
 * The search of what a person typed, or null while no word is long enough. The quotation marks take away the meaning that
 * a mark of the person has for the server, such as the "-" that leaves a word out.
 */
export function searchTextOf(typed: string): string | null {
    const words = [...typed]
        .slice(0, MOST_CHARACTERS)
        .join('')
        .replaceAll('"', ' ')
        .split(/\s+/)
        .filter(word => [...word].length >= SHORTEST_WORD)
        .slice(0, MOST_WORDS)
    return words.length === 0 ? null : words.map(word => `"${word}"`).join(' ')
}
