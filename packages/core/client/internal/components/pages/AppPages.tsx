import { PackageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { packageOfAppRoute } from '@tinycld/core/client/lib/org-routes'
import { Navigator, Slot } from 'one'

/**
 * The pages below `a/(app)`: those of the app itself and of each package. The gate of a package is inside the navigator:
 * a gate around it would unmount it, and the navigator then forgets the page that the user is on.
 */
export function AppPages() {
    return (
        <Navigator>
            <Page />
        </Navigator>
    )
}

function Page() {
    // The state that `Slot` draws, and not `useUrl`: that one changes after the page, so the page of a closed package
    // would mount one time
    const { state } = Navigator.useContext()
    return (
        <PackageGate name={packageOfAppRoute(state.routes[state.index].name)}>
            <Slot />
        </PackageGate>
    )
}
