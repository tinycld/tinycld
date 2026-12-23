import { noticeLabel } from '@tinycld/core/client/internal/lib/connection-indicator'
import { recordServerAnswer } from '@tinycld/core/client/internal/lib/connection-monitor'
import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useConnectionMonitor } from '@tinycld/core/client/internal/lib/use-connection-monitor'
import {
    useServerAddress,
    useServerHost,
} from '@tinycld/core/client/internal/lib/use-server-address'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { probeServer } from '@tinycld/core/client/lib/server-address'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { RefreshCw, ServerOff, WifiOff } from 'lucide-react-native'
import { router } from 'one'
import { Pressable, Text, View } from 'react-native'

const ICONS = { offline: WifiOff, reconnecting: RefreshCw, unreachable: ServerOff }

/**
 * The connection notice at the top of the app. It never covers the app. After a longer loss the notice is a button that
 * opens the options.
 */
export function ConnectionIndicator() {
    useConnectionMonitor()
    return (
        <>
            <ConnectionPill />
            <ConnectionOptionsDialog />
        </>
    )
}

function ConnectionPill() {
    const state = useConnectionStateStore(s => s.state)
    const openOptions = useConnectionStateStore(s => s.openOptions)
    const iconColor = useThemeColor('warning')
    const { top } = useDeviceInsets()
    const host = useServerHost()
    // An open dialog makes the app inert, which would also hide the notice from a screen reader and block its press
    const inertExemptRef = useInertExempt()
    if (state === 'hidden') return null

    const Icon = ICONS[state]
    const label = noticeLabel(state, canSwitchInPlace() ? host : null)
    const hasOptions = state === 'unreachable'
    return (
        <View
            ref={inertExemptRef}
            pointerEvents="box-none"
            className="absolute left-0 right-0 z-50 items-center"
            style={{ top: top + 8 }}
            testID="connection-indicator"
        >
            <Pressable
                disabled={!hasOptions}
                onPress={openOptions}
                accessibilityRole={hasOptions ? 'button' : 'alert'}
                accessibilityLiveRegion="polite"
                accessibilityLabel={label}
                className="flex-row items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 shadow-sm"
            >
                <Icon size={14} color={iconColor} />
                <Text className="text-xs font-medium text-foreground">{label}</Text>
            </Pressable>
        </View>
    )
}

function useConnectionOptions() {
    const isOpen = useConnectionStateStore(s => s.isOptionsOpen)
    const closeOptions = useConnectionStateStore(s => s.closeOptions)
    const address = useServerAddress()
    const retry = useMutation({
        mutationFn: async () => {
            if (address !== null) await probeServer(address)
            recordServerAnswer()
        },
        onSuccess: closeOptions,
        // The dialog shows it
        onError: () => {},
    })
    const close = () => {
        // A failure must not show again the next time that the options open
        retry.reset()
        closeOptions()
    }
    return {
        isOpen,
        address,
        close,
        retry: () => retry.mutate(),
        isRetrying: retry.isPending,
        hasFailed: retry.isError && !retry.isPending,
        chooseServer: () => {
            close()
            router.push(CONNECT_HREF)
        },
    }
}

function ConnectionOptionsDialog() {
    const options = useConnectionOptions()
    const retryLabel = options.isRetrying ? 'Checking…' : 'Retry'
    return (
        <Dialog
            isOpen={options.isOpen}
            onClose={options.close}
            title="Can't reach the server"
            testID="connection-options"
        >
            <Dialog.Body>
                <Text className="text-sm text-muted-foreground">Server</Text>
                <Text className="text-sm text-foreground" selectable>
                    {options.address}
                </Text>
                <RetryFailedMessage isVisible={options.hasFailed} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton label="Choose another server" onPress={options.chooseServer} />
                <Dialog.ActionButton
                    label={retryLabel}
                    onPress={options.retry}
                    isDisabled={options.isRetrying}
                    requiresServer={false}
                    testID="connection-options-retry"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function RetryFailedMessage({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text accessibilityLiveRegion="polite" className="mt-3 text-sm text-danger">
            Still can't reach the server. The app keeps trying on its own.
        </Text>
    )
}
