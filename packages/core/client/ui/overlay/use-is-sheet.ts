import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { useState } from 'react'

/**
 * Whether a surface is a sheet. With `auto`, the width at the open decides it until the next open: a sheet that becomes
 * another surface mounts its content again, so a turn of the device would take away what the user typed.
 */
export function useIsSheet(presentation: string, isOpen: boolean): boolean {
    const isMobile = useBreakpoint() === 'mobile'
    const [atOpen, setAtOpen] = useState({ isOpen, isMobile })
    // In the render, so that the first frame has the right form. A closed sheet keeps it, because it still slides out
    if (atOpen.isOpen !== isOpen) {
        setAtOpen({ isOpen, isMobile: isOpen ? isMobile : atOpen.isMobile })
    }
    return presentation === 'sheet' || (presentation === 'auto' && atOpen.isMobile)
}
