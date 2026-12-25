import {
    DrawerDivider,
    DrawerRow,
} from '@tinycld/core/client/internal/components/workspace/DrawerRow'
import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useSavedServers } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { Plus, Server } from 'lucide-react-native'
import { Text } from 'react-native'

interface ServersDrawerSectionProps {
    /** Closes the drawer, then runs the action. */
    onNavigate: (action: () => void) => void
}

/**
 * The servers in the More drawer. A removal is not here: it signs out of the server, and one wrong press beside a
 * switch would do that. The page for the servers has it.
 */
export function ServersDrawerSection({ onNavigate }: ServersDrawerSectionProps) {
    const { servers, activeOrigin, leaving, switchTo } = useSavedServers()
    const rows = servers.map(({ origin, label }) => {
        const isActive = origin === activeOrigin
        const isLeaving = leaving.includes(origin)
        return (
            <DrawerRow
                key={origin}
                testID={`drawer-server-${label}`}
                label={label}
                accessibilityLabel={isActive ? `${label} (current server)` : `Switch to ${label}`}
                Icon={Server}
                isActive={isActive}
                hasCheck={isActive}
                isDisabled={isLeaving}
                onPress={() => onNavigate(isActive ? () => {} : () => switchTo(origin))}
            >
                <LeavingMark isVisible={isLeaving} />
            </DrawerRow>
        )
    })
    return (
        <>
            <DrawerDivider />
            <Text
                testID="drawer-servers-label"
                className="px-4 pb-2 pt-1 text-xs font-semibold uppercase text-rail-text"
            >
                Servers
            </Text>
            <OpensPageNotice isVisible={!canSwitchInPlace() && servers.length > 1} />
            {rows}
            <DrawerRow
                testID="drawer-add-server"
                label="Add server"
                Icon={Plus}
                onPress={() => onNavigate(() => openPage(CONNECT_HREF))}
            />
        </>
    )
}

function LeavingMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text accessibilityLiveRegion="polite" className="text-xs text-rail-text">
            Removing…
        </Text>
    )
}

// A browser keeps the sign-in of each server apart, so a switch there is not the one of the native app
function OpensPageNotice({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="px-4 pb-2 text-[11px] text-rail-text">
            Opens that server in this tab. You may need to sign in there.
        </Text>
    )
}
