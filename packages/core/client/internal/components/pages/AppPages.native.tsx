import { PackageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { useStackScreenOptions } from '@tinycld/core/client/internal/lib/use-stack-screen-options'
import { packageOfAppRoute } from '@tinycld/core/client/lib/org-routes'
import { Stack } from 'one'
import type { ReactElement } from 'react'

/**
 * The stack of the pages below `a/(app)`. The gate of a package is around each screen and not around the stack: a gate
 * around the stack would unmount it, and the navigator then forgets the page that the user is on.
 */
export function AppPages() {
    return <Stack screenOptions={useStackScreenOptions()} screenLayout={screenLayout} />
}

const screenLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) => (
    <PackageGate name={packageOfAppRoute(route.name)}>{children}</PackageGate>
)
