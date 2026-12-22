import '../global.css'
import { acceptServerHandoff } from '@tinycld/core/lib/server-handoff'
import { Slot } from 'one'

// Here and not in an effect: One reads the address after this module loads, and would write the parameter back
void acceptServerHandoff()

export default function Layout() {
    return <Slot />
}
