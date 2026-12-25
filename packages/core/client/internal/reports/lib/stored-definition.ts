import { readForm } from '@tinycld/core/shared/internal/reports/definition/form'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'

/**
 * The definition of a saved report as the client reads it, the only place that does. Null for one of another version or
 * with a wrong form. Whether its sources exist, only the server says.
 */
export function readStoredDefinition(value: unknown): ReportSpec | null {
    const read = readForm(value)
    return 'spec' in read ? read.spec : null
}
