import { FrameErrorBoundary } from '@tinycld/core/client/internal/components/FrameErrorBoundary'
import { SignedInFrame } from '@tinycld/core/client/internal/components/pages/SignedInFrame'
import { signedInPagesRouter } from '@tinycld/core/client/internal/lib/signed-in-pages-router'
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
        <Stack
            router={signedInPagesRouter}
            screenOptions={useStackScreenOptions()}
            screenLayout={screenLayout}
        />
    )
}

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
