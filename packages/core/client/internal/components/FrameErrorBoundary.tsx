import { FrameErrorView } from '@tinycld/core/client/internal/components/FrameErrorView'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { useRootNavigation } from '@tinycld/core/client/internal/lib/use-root-navigation'
import type { ReactNode } from 'react'

/** The boundary around the frame and its page. Inside the navigator: the error goes away when another page opens. */
export function FrameErrorBoundary({ children }: { children: ReactNode }) {
    const { state } = useRootNavigation()
    return (
        <RootErrorBoundary view={FrameErrorView} page={state}>
            {children}
        </RootErrorBoundary>
    )
}
