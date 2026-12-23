// The limits of one form. A route has no address of its client at the pin (G19), so the limits for one address come with
// Task 16.
import type { RateRule } from '@tinycld/core/server/rate-limit'
import { MB } from '@tinycld/core/shared/internal/lib/web-forms/file-limits'

export const HOUR_MS = 60 * 60 * 1000

// Each submit that passes the stamp counts, also a refused one. So one visitor can close a form for an hour with 200
// refused submits, until Task 16 adds the limits for one address
export const SUBMITS: RateRule = { name: 'forms.submit', limit: 200, windowMs: HOUR_MS }
export const UPLOADS: RateRule = { name: 'forms.upload', limit: 400, windowMs: HOUR_MS }
export const UPLOAD_BYTES: RateRule = {
    name: 'forms.upload-bytes',
    limit: 2048 * MB,
    windowMs: HOUR_MS,
}

// The uploads of one form at one time, so that slow bodies of one form cannot take all places of the route calls
export const UPLOADS_AT_ONCE = 12
/** The longest time of a call of a stream route: no upload holds its place longer. */
export const UPLOAD_PLACE_MS = 10 * 60 * 1000
export const BUSY_RETRY_SECONDS = 10

// A slow phone on a poor network sends some 30 to 50 KB each second
export const MIN_BYTES_PER_SECOND = 16 * 1024
export const SLOW_GRACE_MS = 30_000
export const STALL_MS = 20_000
