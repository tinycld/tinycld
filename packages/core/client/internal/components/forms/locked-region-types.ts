import type { ReactNode } from 'react'

export interface LockedRegionProps {
    isLocked: boolean
    /** What a screen reader says when the lock starts. */
    announcement: string
    children: ReactNode
}
