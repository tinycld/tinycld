import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { PackageShortcuts } from '@tinycld/core/client/internal/components/CoreShortcuts'
import { HelpDrawer } from '@tinycld/core/client/internal/components/help/HelpDrawer'
import { HelpSearchPalette } from '@tinycld/core/client/internal/components/help/HelpSearchPalette'
import { NotificationDrawer } from '@tinycld/core/client/internal/components/notifications/NotificationDrawer'
import { SearchPalette } from '@tinycld/core/client/internal/components/search/SearchPalette'
import { MobileTabBar } from '@tinycld/core/client/internal/components/workspace/MobileTabBar'
import { MoreDrawer } from '@tinycld/core/client/internal/components/workspace/MoreDrawer'
import { PageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { PackageRail } from '@tinycld/core/client/internal/components/workspace/PackageRail'
import { setPageRegion, userActed } from '@tinycld/core/client/internal/lib/page-focus'
import { useStartWaitClock } from '@tinycld/core/client/internal/lib/start-wait'
import { useActivePackage } from '@tinycld/core/client/internal/lib/use-active-package'
import { useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { OverlayHost, useIsSheetHostInUse } from '@tinycld/core/client/ui/overlay'
import { type LayerPlace, useBehindLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { type ReactNode, useEffect } from 'react'
import { View } from 'react-native'

const SIDEBAR_PLACE: readonly LayerPlace[] = ['page']

/**
 * The frame of the app around the page of a signed-in user: the rail in a wide window, the tab bar on a phone.
 *
 * The tree has one shape for each width, and only the parts around the page come and go. Another parent or place would
 * mount the page again when the window crosses a breakpoint (`tests/e2e/shell-frame.spec.ts`).
 */
export function WorkspaceLayout({ children }: { children: ReactNode }) {
    const isMobile = useBreakpoint() === 'mobile'
    const activePackage = useActivePackage()
    const { top, left, right, bottom } = useDeviceInsets()
    usePackageHistory(activePackage)
    usePhoneDrawersOnly(isMobile)
    useStartWaitClock()
    // The sidebar of a phone is a layer inside the page. A sheet is beside the page.
    const behindLayer = useBehindLayer(SIDEBAR_PLACE)

    // The rail and the tab bar take the insets of their own edges, so their background goes to the edge of the glass
    const contentStyle = isMobile
        ? { paddingLeft: left, paddingRight: right }
        : { paddingRight: right, paddingBottom: bottom }
    const activeLabel = useSortedPackages().find(entry => entry.package === activePackage)?.label
    const pageId = activePackage === null ? undefined : `pkg-active-${activePackage}`

    return (
        <View testID="app-frame" className="flex-1 bg-background" style={{ paddingTop: top }}>
            <View className={isMobile ? 'min-h-0 flex-1' : 'min-h-0 flex-1 flex-row'}>
                <FrameBar>
                    <PackageRail isVisible={!isMobile} />
                </FrameBar>
                {/* `clip` on web: a browser scrolls a `hidden` box to show a field that takes the focus, and a sheet with
                    such a field would be at its last place before it slides in */}
                <View
                    className="min-h-0 min-w-0 flex-1 overflow-hidden web:overflow-clip"
                    style={contentStyle}
                >
                    {/* Before the page, whose own title then takes the place of this one */}
                    <DocumentTitle pkg={activeLabel} />
                    <View
                        ref={setPageRegion}
                        testID={pageId}
                        role="main"
                        onTouchStart={userActed}
                        className="min-h-0 flex-1"
                        {...behindLayer}
                    >
                        <PageGate>{children}</PageGate>
                    </View>
                    <SheetHost isMobile={isMobile} />
                    <PhoneDrawer isVisible={isMobile} />
                </View>
                <FrameBar className="z-10">
                    <MobileTabBar isVisible={isMobile} />
                </FrameBar>
            </View>
            <NotificationDrawer />
            <HelpDrawer />
            <HelpSearchPalette />
            <SearchPalette />
            <PackageShortcuts />
        </View>
    )
}

interface FrameBarProps {
    className?: string
    children: ReactNode
}

/**
 * The place of a bar beside the page. Each bar of the frame goes in one: it is out of reach of a screen reader while a
 * layer is open. The place is there also while the bar is not. On web, a sheet makes what is beside it `inert` when it
 * opens, so a bar that comes later, when the phone turns, must come into a place that is `inert` already.
 */
function FrameBar({ className, children }: FrameBarProps) {
    const behindLayer = useBehindLayer()
    return (
        <View className={className} {...behindLayer}>
            {children}
        </View>
    )
}

/**
 * Inside the content box: a sheet rests on the bottom edge of its host, so here it ends at the tab bar. A turn of the
 * phone makes the window wide. An open sheet stays until it closes, and keeps its typed text.
 */
function SheetHost({ isMobile }: { isMobile: boolean }) {
    const isInUse = useIsSheetHostInUse()
    if (!isMobile && !isInUse) return null
    return <OverlayHost name="sheet" />
}

function PhoneDrawer({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <MoreDrawer />
}

/** The wide layout has no More drawer and no sidebar drawer. An open one closes with the turn, or the turn back shows it again. */
function usePhoneDrawersOnly(isMobile: boolean): void {
    useEffect(() => {
        if (isMobile) return
        const { isDrawerOpen, isMoreOpen, setDrawerOpen, setMoreOpen } =
            useWorkspaceStore.getState()
        if (isDrawerOpen) setDrawerOpen(false)
        if (isMoreOpen) setMoreOpen(false)
    }, [isMobile])
}

/** Keeps the page of each package, so that the rail and the tab bar open it again. A new page closes the drawer. */
function usePackageHistory(activePackage: string | null): void {
    // With the query: a page keeps a part of its state there
    const { href } = useUrl()
    useEffect(() => {
        const { isDrawerOpen, setDrawerOpen, setLastPackageHref } = useWorkspaceStore.getState()
        if (isDrawerOpen) setDrawerOpen(false)
        if (activePackage !== null) setLastPackageHref(activePackage, href)
    }, [activePackage, href])
}
