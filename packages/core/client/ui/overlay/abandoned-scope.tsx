import type { ReactNode } from 'react'
import { AbandonedProvider, CoveredProvider, useIsCovered } from './covered'

interface AbandonedScopeProps {
    /** The answer of `useCloseOnNavigate`. */
    isAbandoned: boolean
    children?: ReactNode
}

/**
 * Around the content of an overlay that stays mounted while it is abandoned.
 * Its forms then count as gone, and it is also covered: its inputs take no
 * keys and its shortcuts do not run.
 */
export function AbandonedScope({ isAbandoned, children }: AbandonedScopeProps) {
    const isCovered = useIsCovered()
    return (
        <AbandonedProvider value={isAbandoned}>
            <CoveredProvider value={isAbandoned || isCovered}>{children}</CoveredProvider>
        </AbandonedProvider>
    )
}

/** The style of an abandoned overlay. */
export const HIDDEN = { display: 'none' } as const
