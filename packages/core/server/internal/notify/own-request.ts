// The check of the call `core.notifySelf`. Its text comes from a client, which can send 1 MiB.

import { MAX_DETAILS_BYTES } from '@tinycld/core/server/internal/notify/request'
import type { OwnNotification } from '@tinycld/core/shared/internal/lib/notify/own-notification'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** The log has the record of a delivery that fails, so it must not be a text of the user. */
const COLLECTION = /^([a-z][a-z0-9]*\/)?[a-z][a-z0-9_]*$/
const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

// Strict, so that a call that names a user is refused, and does not go to the caller by mistake
const ownSchema: z.ZodType<OwnNotification> = z.strictObject({
    package: z.string(),
    type: z.string(),
    title: z.string(),
    body: z.string().optional(),
    path: z.string().optional(),
    record: z
        .strictObject({ collection: z.string().regex(COLLECTION), id: z.string().regex(ULID) })
        .optional(),
    details: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .optional(),
})

/** More than anybody needs, and few enough to read them all. */
const MOST_DETAILS = 100

/** A short look, which ends at the first name over a limit. The exact size comes after it, in `checkedRequest`. */
function isTooLarge(details: unknown): boolean {
    if (typeof details !== 'object' || details === null) return false
    let count = 0
    // A character has one byte or more, so this is never above the real size
    let bytes = 0
    for (const name in details) {
        count += 1
        const value: unknown = Reflect.get(details, name)
        bytes += name.length + (typeof value === 'string' ? value.length : 0)
        if (count > MOST_DETAILS || bytes > MAX_DETAILS_BYTES) return true
    }
    return false
}

/** The call, `large_details` when it has too many or too large ones, or null when its form is wrong. */
export function readOwn(args: unknown): OwnNotification | 'large_details' | null {
    // Before zod, which reads each name and value. These are the arguments of a function, so no `maxBytes` of a schema
    // bounds them
    if (
        typeof args === 'object' &&
        args !== null &&
        'details' in args &&
        isTooLarge(args.details)
    ) {
        return 'large_details'
    }
    const { success, data } = ownSchema.safeParse(args)
    return success ? data : null
}
