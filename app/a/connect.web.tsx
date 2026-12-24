import { ConnectScreen } from '@tinycld/core/client/internal/components/connect/ConnectScreen'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'
import { getCoreConfigOptional } from '@tinycld/core/client/lib/core-config'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A web page is always on a server, so here the user only adds another one or goes to it. */
export default function ConnectWeb() {
    const brandName = getCoreConfigOptional()?.brandName ?? 'TinyCld'
    const copy = {
        eyebrow: 'SERVERS',
        headline: 'Choose or connect a',
        headlineAccent: 'server.',
        body: `Your browser opens the page of the other server, and you sign in there. ${brandName} keeps the list in this browser.`,
    }
    return (
        <WithSession>
            <ConnectScreen copy={copy} brandName={brandName} />
        </WithSession>
    )
}
