import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { LoadingBody } from './ReportStates'

/**
 * Sends the reader of a report on core's route to the route of the package that draws it. `from` is the address of
 * core's route. The redirect does not take the reader back from a page that they chose meanwhile.
 */
export function PackageReportRedirect({ from, path }: { from: string; path: string }) {
    useLandingRedirect(from, appHref(path))
    return <LoadingBody isVisible />
}
