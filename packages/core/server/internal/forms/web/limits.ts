// The limits of one form. A route has no address of its client at the pin (G19), so the limits for one address come with
// Task 16.
import type { RateRule } from '@tinycld/core/server/rate-limit'
import { MB } from '@tinycld/core/shared/internal/lib/web-forms/file-limits'

export const HOUR_MS = 60 * 60 * 1000

export const SUBMITS: RateRule = { name: 'forms.submit', limit: 200, windowMs: HOUR_MS }
export const UPLOADS: RateRule = { name: 'forms.upload', limit: 400, windowMs: HOUR_MS }
export const UPLOAD_BYTES: RateRule = {
    name: 'forms.upload-bytes',
    limit: 2048 * MB,
    windowMs: HOUR_MS,
}
