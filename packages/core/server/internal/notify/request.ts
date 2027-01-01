import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { MAX_PATH, safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

/** The highest first character of a ULID. An id of `newId()` starts with the time, and gets it only after the year 9,000. */
const KEY_ID_MARK = '7'

export interface NotificationRequest {
    type: string
    /** At most 200 characters. A longer one is cut. */
    title: string
    /** At most 1000 characters. A longer one is cut. */
    body?: string
    /** A page of the app, `/a/…` or `/p/…`, that a tap opens. At most 1000 characters. */
    path?: string
    /**
     * The subject. Without it, a kind with the access `record` is refused, and nobody can withdraw the notification. The
     * collection and the id have at most 200 characters each. A longer one is refused.
     */
    record?: RecordRef
    /** At most 8 KiB as JSON in UTF-8. Larger ones are refused, because a cut value would be wrong. */
    details?: Record<string, string | number | boolean | null>
    /**
     * The package whose data the text has, when it is not the one of the type: a user with the level `none` there gets
     * nothing. It is not stored in the row.
     */
    dataPackage?: string
}

// A client loads whole rows, and so does server code that lists them: a row that does not fit in the memory of a call
// ends it.
export const MAX_DETAILS_BYTES = 8 * 1024
export const MAX_RECORD_PART = 200

// Four bytes is the most for one character
const TITLE = { characters: 200, bytes: 800 }
const BODY = { characters: 1000, bytes: 4000 }

/** The title as the delivery stores it. A title that is empty after this is refused. */
export const fitTitle = (title: string) => fitText(title, TITLE)

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/**
 * The request with its texts in their limits. It throws for a mistake of the caller, which must not end as a message that
 * nobody gets. No error has a text of the request, because the log shows it.
 */
export function checkedRequest(pkg: string, request: NotificationRequest): NotificationRequest {
    const { type, title, body, path, record, details, dataPackage } = request
    const wrong = (problem: string) => new Error(`${pkg}: a notification '${type}' ${problem}`)
    const kind = kindOf(pkg, type)
    if (kind === undefined) throw wrong('has a type that the package did not give')
    const hasRecord = Boolean(record?.collection && record.id)
    // A record of another kind only says what the message is about: the access does not depend on it
    if (!hasRecord && (kind.access === 'record' || record !== undefined)) {
        throw wrong('needs a record with a collection and an id')
    }
    if (record && Math.max(record.collection.length, record.id.length) > MAX_RECORD_PART) {
        throw wrong(`has a record with a collection or an id over ${MAX_RECORD_PART} characters`)
    }
    if (details !== undefined && bytesOf(details) > MAX_DETAILS_BYTES) {
        throw wrong(`has details over ${MAX_DETAILS_BYTES} bytes`)
    }
    if (path !== undefined && (path.length > MAX_PATH || safePath(path) === null)) {
        throw wrong('has a path that is no page of the app, or that is too long')
    }
    const fitted = fitTitle(title)
    if (fitted.trim() === '') throw wrong('has no title')
    // The payload of a job must have no key with the value `undefined`
    return {
        type,
        title: fitted,
        ...(body !== undefined && { body: fitText(body, BODY) }),
        ...(path !== undefined && { path }),
        ...(record !== undefined && {
            record: { collection: record.collection, id: record.id },
        }),
        ...(details !== undefined && { details }),
        ...(dataPackage !== undefined && { dataPackage }),
    }
}

const ULID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * The id of the notification of a user for a key. It is a ULID with no time in it. The same call always gives the same
 * id, so the row itself says that the user has this notification.
 *
 * Another user can know each of the parts. So no client may create a row: with this id, it would take the place of the
 * notification.
 */
export async function notificationId(
    pkg: string,
    key: string,
    type: string,
    userId: string
): Promise<string> {
    const parts = new TextEncoder().encode(JSON.stringify([pkg, key, type, userId]))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', parts))
    // A ULID has 26 characters of 5 bits
    const characters = Array.from(digest.subarray(0, 25), byte => ULID_CHARACTERS.charAt(byte % 32))
    return KEY_ID_MARK + characters.join('')
}
