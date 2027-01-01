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

/**
 * Says if a reader gets a notification. It asks for the access before it looks at the switch, so `muted` tells
 * nothing about a record that the reader cannot read. An error of `canRead` goes to the caller: it is no answer.
 */
export async function decide(input: {
    kind: NotificationKind | undefined
    reader: Reader | null
    /** The reader switched the type off. */
    isOff: boolean
    record: RecordRef | null
    /** For `canRead`. */
    db: ReadDb
    /** The reader has a row of the level `none` in the package of the type. It does not bind an owner or an admin. */
    isRefused?: boolean
}): Promise<Decision> {
    const { kind, reader, isOff, record, db, isRefused = false } = input
    if (kind === undefined) return 'unknown_kind'
    if (reader === null || reader.disabled) return 'no_user'
    if (isRefused && !ADMINISTRATORS.includes(reader.role)) return 'hidden'
    if (!(await hasAccess(kind, reader, record, db))) return 'hidden'
    return kind.isMutable && isOff ? 'muted' : 'deliver'
}
