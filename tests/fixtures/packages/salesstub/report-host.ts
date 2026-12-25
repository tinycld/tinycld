import type { ReportHostContribution } from '@tinycld/core/client/reports/lib/report-hosts'

// The entry of `core.reportHost`: the package draws the reports of the source `salesstub.hosted` on its own route, and
// each call of one says that it is about the teams of the north.
export default {
    sourcePrefix: 'salesstub.hosted',
    routes: {
        report: id => `salesstub/reports/${id}`,
        newReport: source => `salesstub/reports/new?source=${source}`,
    },
    query: () => ({ region: 'north' }),
} satisfies ReportHostContribution
