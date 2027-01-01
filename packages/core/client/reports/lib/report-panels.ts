import type { LoadPart } from '@tinycld/core/client/file-viewer/types'
import type { ReportPanelProps } from '@tinycld/core/client/reports/hooks/use-panel-title'

/**
 * The default export of an entry of the slot `core.reportPanels`: the component that a report shows beside itself for a
 * row whose `open` is `<package>/<path>/…`. Keep the module of the entry small: `load` loads the component when the
 * first record opens.
 */
export interface ReportPanelContribution {
    /** Segments of letters, digits, `_` and `-`, joined by `/`. */
    path: string
    load: LoadPart<ReportPanelProps>
}
