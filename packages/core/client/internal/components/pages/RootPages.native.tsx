import { FrameErrorBoundary } from '@tinycld/core/client/internal/components/FrameErrorBoundary'
import { SignedInFrame } from '@tinycld/core/client/internal/components/pages/SignedInFrame'
import { useStackScreenOptions } from '@tinycld/core/client/internal/lib/use-stack-screen-options'
import { isPublicPath, isSetupStepPath, pathOfRoute } from '@tinycld/core/client/lib/org-routes'
import { Stack } from 'one'
import type { ReactElement, ReactNode } from 'react'

/**
 * The root navigator of a phone: a stack, so that "back" from a public page returns to the page before, with its state.
 * The gate goes around each screen, by the route of that screen. Not `Stack.Protected`: it takes a screen out of the
 * navigator, and the address of a link is then lost.
 */
export function RootPages() {
    return (
        <Stack screenOptions={useStackScreenOptions()} screenLayout={screenLayout}>
            {/* One screen for all signed-in pages: a link from a public page must not add a second frame */}
            <Stack.Screen name="a/(app)" getId={signedInPagesId} />
        </Stack>
    )
}

const signedInPagesId = () => 'a/(app)'

const screenLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) => (
    <RootScreen route={route.name}>{children}</RootScreen>
)

function RootScreen({ route, children }: { route: string; children: ReactNode }) {
    const path = pathOfRoute(route)
    const page = isPublicPath(path) ? (
        children
    ) : (
        <SignedInFrame isSetupStep={isSetupStepPath(path)}>{children}</SignedInFrame>
    )
    return <FrameErrorBoundary>{page}</FrameErrorBoundary>
}
