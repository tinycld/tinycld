import type { ReadDb } from 'ferrobase:server'
import type {
    NotificationKind,
    Reader,
    RecordRef,
} from '@tinycld/core/server/internal/notify/kinds'

export type Decision = 'deliver' | 'muted' | 'hidden' | 'no_user' | 'unknown_kind'

const ADMINISTRATORS = ['owner', 'admin']

async function hasAccess(
    kind: NotificationKind,
    reader: Reader,
    record: RecordRef | null,
    db: ReadDb
) {
    if (kind.access === 'record') return record !== null && (await kind.canRead(reader, record, db))
    if (kind.access === 'administrators') return ADMINISTRATORS.includes(reader.role)
    return kind.access === 'self'
}

/** Only `false` is off, so a kind that is new to the user is on. */
export function isOff(preferences: unknown, type: string) {
    if (typeof preferences !== 'object' || preferences === null) return false
    return new Map<string, unknown>(Object.entries(preferences)).get(type) === false
}

/**
 * Says if a reader gets a notification. It asks for the access before it reads the preferences, so `muted` tells
 * nothing about a record that the reader cannot read. An error of `canRead` goes to the caller: it is no answer.
 */
export async function decide(input: {
    kind: NotificationKind | undefined
    reader: Reader | null
    /** The stored value: an object with `false` for each type that is off. */
    preferences: unknown
    record: RecordRef | null
    /** For `canRead`. */
    db: ReadDb
}): Promise<Decision> {
    const { kind, reader, preferences, record, db } = input
    if (kind === undefined) return 'unknown_kind'
    if (reader === null || reader.disabled) return 'no_user'
    if (!(await hasAccess(kind, reader, record, db))) return 'hidden'
    return kind.isMutable && isOff(preferences, kind.type) ? 'muted' : 'deliver'
}
