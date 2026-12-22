import '../global.css'
import { PublicDataProvider } from '@tinycld/core/lib/data-context'
import { acceptServerHandoff } from '@tinycld/core/lib/server-handoff'
import { Slot } from 'one'

// Here and not in an effect: One reads the address after this module loads, and would write the parameter back
acceptServerHandoff()

export default function Layout() {
    return (
        <PublicDataProvider>
            <Slot />
        </PublicDataProvider>
    )
}
