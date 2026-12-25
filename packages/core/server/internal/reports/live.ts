import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { specOf } from '@tinycld/core/server/internal/reports/stored'

/**
 * Whether a run of the saved report is live also when its source is `notLive`: a shipped report with `live` that still
 * has the shipped definition. The package measured only that one.
 */
export function liveOfShipped(row: { shipped_key?: string | null; spec?: unknown }): boolean {
    const report = providedReports().shipped.find(({ key }) => key === row.shipped_key)
    return report?.live === true && isSame(report.spec, specOf(row))
}
