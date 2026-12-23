import { FrameErrorView } from '@tinycld/core/client/internal/components/FrameErrorView'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { Navigator } from 'one'
import type { ReactNode } from 'react'

/** The boundary around the frame and its page. Inside `Navigator`: the error goes away when another page opens. */
export function FrameErrorBoundary({ children }: { children: ReactNode }) {
    const { state } = Navigator.useContext()
    return (
        <RootErrorBoundary view={FrameErrorView} page={state}>
            {children}
        </RootErrorBoundary>
    )
}
