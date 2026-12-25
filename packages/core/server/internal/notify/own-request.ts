// The check of the call `core.notifySelf`. Its text comes from a client, which can send 1 MiB.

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

/** The call, or null when its form is wrong. */
export function readOwn(args: unknown): OwnNotification | 'large_details' | null {
    const { success, data } = ownSchema.safeParse(args)
    return success ? data : null
}
