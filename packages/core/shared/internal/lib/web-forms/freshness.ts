import {
    POW_LIFE_MS,
    STAMP_LIFE_MS,
    TICKET_LIFE_MS,
} from '@tinycld/core/shared/internal/lib/web-forms/proof'

// The app renews each a little before the server refuses it
export const POW_MAX_AGE_MS = POW_LIFE_MS - 60 * 1000
export const STAMP_MAX_AGE_MS = STAMP_LIFE_MS - 10 * 60 * 1000
export const TICKET_MAX_AGE_MS = TICKET_LIFE_MS - 10 * 60 * 1000

export function isStale(at: number, now: number, maxAgeMs: number): boolean {
    return now - at > maxAgeMs
}
