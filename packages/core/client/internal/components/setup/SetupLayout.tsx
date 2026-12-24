import { HelpDrawer } from '@tinycld/core/client/internal/components/help/HelpDrawer'
import { useStartWaitClock } from '@tinycld/core/client/internal/lib/start-wait'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useBehindLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import type { ReactNode } from 'react'
import { View } from 'react-native'

/** The frame around the setup steps, in place of the rail and the tab bar: the user has no app to go to yet. */
export function SetupLayout({ children }: { children: ReactNode }) {
    const { top, left, right, bottom } = useDeviceInsets()
    // The steps of the packages wait for the hidden apps and the terms, as the start of the app does
    useStartWaitClock()
    const behindLayer = useBehindLayer()
    const insets = {
        paddingTop: top,
        paddingLeft: left,
        paddingRight: right,
        paddingBottom: bottom,
    }
    return (
        <View className="flex-1 bg-background" style={insets}>
            <View className="min-h-0 flex-1" {...behindLayer}>
                {children}
            </View>
            {/* The pages of the help are in the frame of the app */}
            <HelpDrawer hasReadAllLink={false} />
        </View>
    )
}
