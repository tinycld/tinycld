// For a write that the limit does not refuse by itself, such as a file client that needs the status before it sends the
// bytes. This code runs with the objects of the calling package, so it does not reach `ferrobase:server`.
import {
    type CounterDb,
    countChanges,
    isStorageFull,
} from '@tinycld/core/server/internal/quota/usage'

export type StorageRoom =
    | { hasRoom: true }
    | { hasRoom: false; code: 'storage_full'; message: string }

/** The `db` of the calling package, with full authority. */
export interface RoomDb {
    transaction<T>(run: (tx: CounterDb) => Promise<T>): Promise<T>
}

export interface RoomRequest {
    /** The name of the package that calls. */
    package: string
    /** The user who would own the bytes, or null for shared data: then only the organization has a limit. */
    user: string | null
    bytes: number
}

/**
 * If the limits have room for `bytes` more, with the code and the text of the refusal that a write would get. It holds no
 * room: the check of the write stays the authority. Call it in a route, a function or a job, outside a transaction.
 *
 * Only core can read the limit of the organization, and its check runs when a counter changes. So this counts the bytes
 * in a transaction, and then always undoes it. Thus it takes the writer for a short time.
 */
export async function storageRoom(
    db: RoomDb,
    { package: pkg, user, bytes }: RoomRequest
): Promise<StorageRoom> {
    // Both would give a wrong answer with no message: an empty name is the counter of the organization, and a size that
    // is no number of bytes counts as 0
    if (user === '') throw new Error('storageRoom: user is a user id or null, not an empty text')
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
        throw new Error(`storageRoom: bytes is a whole number of 0 or more, not ${bytes}`)
    }
    const source = { package: pkg, collection: pkg, sizeField: 'bytes', ownerField: 'user' }
    const undo = new Error('the count of a question about room is not kept')
    let room: StorageRoom | undefined
    try {
        await db.transaction(async tx => {
            try {
                // No log line for a counter that is not exact: this count is not kept
                await countChanges(tx, source, [{ record: { bytes, user }, old: null }], () => {})
                room = { hasRoom: true }
            } catch (error) {
                if (!isStorageFull(error)) throw error
                room = { hasRoom: false, code: 'storage_full', message: error.message }
            }
            throw undo
        })
    } catch (error) {
        if (room === undefined) throw error
    }
    if (room === undefined) throw new Error('the question about room did not run')
    return room
}
