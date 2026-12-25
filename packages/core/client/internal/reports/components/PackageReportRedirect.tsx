import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { useParams } from 'one'
import { keepSearch } from '../lib/keep-search'
import { reportHref } from '../lib/report-base'
import { LoadingBody } from './ReportStates'

/**
 * Sends the reader of a report on core's route to the route of the package that draws it, with the search params of the
 * address: a copied link and a drill hold their choices there. `from` is the address of core's route. The redirect does
 * not take the reader back from a page that they chose meanwhile.
 */
export function PackageReportRedirect({ from, path }: { from: string; path: string }) {
    const params = useParams<Record<string, string | string[]>>()
    useLandingRedirect(from, reportHref(keepSearch(path, params)))
    return <LoadingBody isVisible />
}
