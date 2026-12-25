// The name of what a check of the saved reports says: it changes with the reports of the packages and with their
// sources. The build job and the route `validate` both need it.
import { providedReports } from '@tinycld/core/server/internal/reports/entries'

/** Change it when this code gives another result for the same packages: the reports are then checked again. */
const CHECK_VERSION = 1

export async function digestOf(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export function buildHash(): Promise<string> {
    const { sources, shipped } = providedReports()
    return digestOf(JSON.stringify([CHECK_VERSION, sources, shipped]))
}
