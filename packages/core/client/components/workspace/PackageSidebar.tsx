import {
    type Breakpoint,
    useBreakpoint,
} from '@tinycld/core/client/components/workspace/use-breakpoint'
import { MobileDrawer } from '@tinycld/core/client/internal/components/workspace/MobileDrawer'
import { usePanelStore } from '@tinycld/core/client/internal/lib/stores/panel-store'
import { useBehindLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { type ReactNode, useEffect } from 'react'
import { Platform, View } from 'react-native'

// A tablet is too narrow for the full width: the toolbar of a page would leave the screen
const WIDTHS: Record<Breakpoint, number> = { desktop: 260, tablet: 175, mobile: 0 }

const WIDTH_TRANSITION =
    Platform.OS === 'web'
        ? ({ transition: 'width 0.25s cubic-bezier(0.4, 0, 0.2, 1)' } as object)
        : undefined

interface PackageSidebarProps {
    /** The content of the sidebar, made of the parts in `components/sidebar-primitives`. */
    sidebar: ReactNode
    /** The pages of the package. */
    children: ReactNode
}

/**
 * The place of a sidebar in the frame: a panel beside the page in a wide window, a drawer above it on a phone. The
 * layout of a package renders it around its pages:
 *
 *     export default function Layout() {
 *         return (
 *             <PackageSidebar sidebar={<NotesSidebar />}>
 *                 <PageStack />
 *             </PackageSidebar>
 *         )
 *     }
 *
 * On a phone, open it with `setDrawerOpen(true)` of `useWorkspaceStore`.
 */
export function PackageSidebar({ sidebar, children }: PackageSidebarProps) {
    const breakpoint = useBreakpoint()
    const isMobile = breakpoint === 'mobile'
    useHasSidebar()
    const behindLayer = useBehindLayer()
    return (
        <View className="min-h-0 flex-1 flex-row">
            <DockedSidebar isVisible={!isMobile} width={WIDTHS[breakpoint]}>
                {sidebar}
            </DockedSidebar>
            <View className="min-h-0 min-w-0 flex-1" {...behindLayer}>
                {children}
            </View>
            <MobileDrawer isVisible={isMobile}>{sidebar}</MobileDrawer>
        </View>
    )
}

/** Tells the rail that this page has a sidebar. */
function useHasSidebar(): void {
    useEffect(() => {
        usePanelStore.setState({ hasSidebar: true })
        return () => {
            usePanelStore.setState({ hasSidebar: false })
        }
    }, [])
}

interface DockedSidebarProps {
    isVisible: boolean
    width: number
    children: ReactNode
}

function DockedSidebar({ isVisible, width, children }: DockedSidebarProps) {
    const isOpen = usePanelStore(s => s.isSidebarOpen)
    if (!isVisible) return null
    return (
        <View
            className={`overflow-hidden border-border bg-sidebar-background ${isOpen ? 'border-r' : ''}`}
            style={[{ width: isOpen ? width : 0 }, WIDTH_TRANSITION]}
        >
            {/* A closed sidebar has no width but its content is still there: it must take no focus */}
            <View
                testID="package-sidebar-mounted"
                aria-hidden={!isOpen}
                className="min-h-0 flex-1"
                style={{ width, display: isOpen ? 'flex' : 'none' }}
            >
                {children}
            </View>
        </View>
    )
}
