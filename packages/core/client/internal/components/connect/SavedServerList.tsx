import { openCurrentServer } from '@tinycld/core/client/internal/lib/open-current-server'
import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useSavedServers } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { SavedServer } from '@tinycld/core/client/lib/servers'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Server, X } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

function useServerRows(onRemove: SavedServerListProps['onRemove']) {
    const { servers, activeOrigin, switchTo, remove } = useSavedServers()
    const removal = useMutation({ mutationFn: remove })
    const removeNow = ({ origin }: SavedServer) => removal.mutate(origin)

    function open(origin: string): void {
        if (origin === activeOrigin) {
            openPage('/', { action: 'replace' })
            return
        }
        switchTo(origin)
        openCurrentServer()
    }

    return servers.map(server => {
        const isActive = server.origin === activeOrigin
        return {
            server,
            isActive,
            // A web page is always on its own server
            canRemove: canSwitchInPlace() || !isActive,
            onOpen: () => open(server.origin),
            onRemove: () => (onRemove ?? removeNow)(server),
        }
    })
}

interface SavedServerListProps {
    /** False inside the app, where the user is already on the current server. */
    canOpenCurrent?: boolean
    /** In place of the removal, for a screen that asks a question first. */
    onRemove?: (server: SavedServer) => void
}

/** The servers of this device. A press opens one. Each keeps its own sign-in. */
export function SavedServerList({ canOpenCurrent = true, onRemove }: SavedServerListProps) {
    const rows = useServerRows(onRemove)
    if (rows.length === 0) return null
    const items = rows.map(row => (
        <ServerRow key={row.server.origin} canOpen={canOpenCurrent || !row.isActive} {...row} />
    ))
    return (
        <View testID="saved-servers">
            <Text className="mb-1.5 text-sm font-semibold text-foreground">Your servers</Text>
            <View className="gap-2">{items}</View>
        </View>
    )
}

interface ServerRowProps {
    server: SavedServer
    isActive: boolean
    canOpen: boolean
    canRemove: boolean
    onOpen: () => void
    onRemove: () => void
}

function ServerRow(props: ServerRowProps) {
    const { server, isActive, canOpen, canRemove, onOpen, onRemove } = props
    const color = useThemeColor('muted-foreground')
    return (
        <View className="flex-row items-center rounded-xl border border-border bg-surface">
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={isActive ? `${server.label} (current server)` : server.label}
                disabled={!canOpen}
                onPress={onOpen}
                className="min-w-0 flex-1 flex-row items-center gap-3 px-4 py-3.5"
            >
                <Server size={16} color={color} />
                <Text numberOfLines={1} className="shrink text-sm font-medium text-foreground">
                    {server.label}
                </Text>
                <CurrentMark isVisible={isActive} />
            </Pressable>
            <RemoveButton isVisible={canRemove} label={server.label} onPress={onRemove} />
        </View>
    )
}

function CurrentMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">Current</Text>
}

interface RemoveButtonProps {
    isVisible: boolean
    label: string
    onPress: () => void
}

function RemoveButton({ isVisible, label, onPress }: RemoveButtonProps) {
    const color = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${label}`}
            onPress={onPress}
            hitSlop={6}
            className="px-4 py-3.5"
        >
            <X size={16} color={color} />
        </Pressable>
    )
}
