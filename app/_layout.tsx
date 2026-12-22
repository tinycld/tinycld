import '../global.css'
import { LateLink } from '@tinycld/core/components/connect/LateLink'
import { acceptLinkToken } from '@tinycld/core/lib/accept-link-token'
import { PublicDataProvider } from '@tinycld/core/lib/data-context'
import { acceptServerHandoff } from '@tinycld/core/lib/server-handoff'
import { Slot } from 'one'

// Here and not in an effect: One reads the address after this module loads, and would write these parts back
acceptServerHandoff()
acceptLinkToken()

export default function Layout() {
    return (
        <PublicDataProvider>
            <Slot />
            <LateLink />
        </PublicDataProvider>
    )
}
