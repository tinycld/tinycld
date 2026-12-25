import { bindReportRoutes, type ReportServer } from '@tinycld/core/server/internal/reports/bind'
import { addShippedReport, addSource } from '@tinycld/core/server/internal/reports/entries'
import type {
    ReportSource,
    ShippedReport,
} from '@tinycld/core/server/internal/reports/source-types'

export type { ReportServer } from '@tinycld/core/server/internal/reports/bind'
export type {
    ReportField,
    ReportReader,
    ReportSource,
    ShippedReport,
    SourceCondition,
    SourcePart,
} from '@tinycld/core/server/internal/reports/source-types'

/**
 * Gives a source of reports of a package, and makes the addresses of the package that run its reports. Call it at the top
 * of the server entry of the package, with the objects of the package. It throws for a key that is wrong. A source with
 * another error is left out at the first use, with a line in the log, and `pnpm run check` finds it.
 */
export function provideReportSource(server: ReportServer, source: ReportSource): void {
    bindReportRoutes(server, addSource(source))
}

/** Gives a report that comes with the package. Call it at the top of the server entry of the package. */
export function provideShippedReport(report: ShippedReport): void {
    addShippedReport(report)
}
