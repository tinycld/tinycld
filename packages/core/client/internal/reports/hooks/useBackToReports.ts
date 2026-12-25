import { openPage } from '@tinycld/core/client/lib/open-page'
import { useOrgHref } from '@tinycld/core/client/lib/org-routes'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { reportBack } from '../lib/report-back'
import { useReportBase } from '../lib/report-base'
import { useReportRecord } from './useReportRecord'

// A report is opened from the hub, which the router history still holds. Going
// back returns to it; a deep link with nothing to go back to lands on the hub.
export function useBackToReports() {
    const orgHref = useOrgHref()
    const base = useReportBase()
    return useNavigateBack(() => orgHref(base))
}

/**
 * The back link of a report opened from report `fromId`. It returns to the source as
 * the reader left it (history back), or, opened from a pasted link with no history,
 * opens the source with its defaults.
 */
export function useReportBack(fromId: string): { label: string; onBack: () => void } {
    const orgHref = useOrgHref()
    const base = useReportBase()
    const source = useReportRecord(fromId)
    const goBack = useNavigateBack(() => orgHref(`${base}/${fromId}`))
    const back = reportBack(source.state, source.record?.title)
    const onBack = () => {
        if (back.to === 'hub') {
            openPage(orgHref(base), { action: 'replace' })
            return
        }
        // A failed read stays failed for the next screen's query of the same record
        // until it is recovered, so the source screen would open on its error.
        if (source.state === 'error') source.retry()
        goBack()
    }
    return { label: back.label, onBack }
}
