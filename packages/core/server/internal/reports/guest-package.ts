// The package whose guests read a stored report. The read rule of `core/reports` reads it from the row, and only the
// hooks of a save write it (`saved.ts`).
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import type { ShippedReport } from '@tinycld/core/server/internal/reports/source-types'
import { specOf } from '@tinycld/core/server/internal/reports/stored'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'

interface Row {
    shipped_key?: string | null
    title?: string | null
    description?: string | null
    source?: string | null
    spec?: unknown
}

/**
 * Null for each report that no guest reads: a report of a person, one of core, and a shipped one whose title, description
 * or definition is not what an installed package ships. So a guest never reads a text that a person wrote.
 */
export function guestPackageOf(row: Row, shipped: readonly ShippedReport[]): string | null {
    const key = row.shipped_key
    const report = key ? shipped.find(one => one.key === key) : undefined
    // The package gives an unpublished report to nobody: a manager who publishes it does not open it for guests
    if (!report || report.unpublished) return null
    const pkg = packageOfSource(report.key)
    // Core is no app, so no level of a package can open its reports
    if (pkg === 'core' || pkg !== packageOfSource(row.source ?? '')) return null
    const isAsShipped =
        row.title === report.title.trim() &&
        (row.description ?? '') === (report.description ?? '') &&
        isSame(report.spec, specOf(row))
    return isAsShipped ? pkg : null
}
