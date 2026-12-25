import { bindReportRoutes, type ReportServer } from '@tinycld/core/server/internal/reports/bind'
import { addShippedReport, addSource } from '@tinycld/core/server/internal/reports/entries'
import type {
    ReportSource,
    ShippedReport,
} from '@tinycld/core/server/internal/reports/source-types'

export type { ReportServer } from '@tinycld/core/server/internal/reports/bind'
export { ReaderRefused } from '@tinycld/core/server/internal/reports/reader-refused'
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
 * of the server entry of the package, with the objects of the package. It throws for a key that is not `<package>.<name>`
 * or is there. A source with another error is left out at the first use, with a line in the log. `pnpm run check` finds
 * these errors, and a key that starts with the name of another package.
 */
export function provideReportSource(server: ReportServer, source: ReportSource): void {
    addSource(source)
    bindReportRoutes(server)
}

/** Gives a report that comes with the package. Call it at the top of the server entry of the package. */
export function provideShippedReport(report: ShippedReport): void {
    addShippedReport(report)
}
