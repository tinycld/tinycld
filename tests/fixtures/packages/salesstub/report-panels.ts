import type { ReportPanelContribution } from '@tinycld/core/client/reports/lib/report-panels'

// The entry of `core.reportPanels`: a report shows the records under `salesstub/panel/` beside itself.
export default {
    path: 'panel',
    load: () => import('./components/record-panel'),
} satisfies ReportPanelContribution
