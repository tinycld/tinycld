// What the history shows about the actions of a run. Pure functions.

import { isRecord } from '@tinycld/core/client/lib/errors'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'

export interface RunResult {
    /** A rule can have the same action two times, and a result has no id. */
    key: string
    ref: string
    status: 'ok' | 'error' | 'skipped'
    message?: string
}

/** The results of a stored run. A status that this client does not know is an error: the user must not read it as done. */
export function resultsOf(stored: unknown): RunResult[] {
    if (!Array.isArray(stored)) return []
    return stored.filter(isRecord).flatMap(({ ref, status, message }, index) => {
        if (typeof ref !== 'string') return []
        const known = status === 'ok' || status === 'skipped' ? status : 'error'
        const text = typeof message === 'string' && message !== '' ? { message } : {}
        return [{ key: `${index}`, ref, status: known, ...text }]
    })
}

export const actionLabels = (catalog: CatalogResponse | undefined): ReadonlyMap<string, string> =>
    new Map(catalog?.actions.map(({ ref, label }) => [ref, label]))
