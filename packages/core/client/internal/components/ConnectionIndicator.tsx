import {
    LostWorkAnnouncer,
    LostWorkNotices,
} from '@tinycld/core/client/internal/components/LostWorkNotices'
import { UpdatePill } from '@tinycld/core/client/internal/components/UpdatePill'
import {
    type ConnectionIndicatorState,
    noticeLabel,
} from '@tinycld/core/client/internal/lib/connection-indicator'
import { recordServerAnswer } from '@tinycld/core/client/internal/lib/connection-monitor'
import { renewSessionNow } from '@tinycld/core/client/internal/lib/renew-session'
import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import {
    leftEntries,
    useLostWorkStore,
} from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import { connectionBeside, updateNotice } from '@tinycld/core/client/internal/lib/update-notice'
import { useConnectionMonitor } from '@tinycld/core/client/internal/lib/use-connection-monitor'
import {
    useServerAddress,
    useServerHost,
} from '@tinycld/core/client/internal/lib/use-server-address'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { probeServer } from '@tinycld/core/client/lib/server-address'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayPortal } from '@tinycld/core/client/ui/overlay'
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { RefreshCw, ServerOff, WifiOff } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

const ICONS = { offline: WifiOff, reconnecting: RefreshCw, unreachable: ServerOff }

/**
 * The notices at the top of the app: the one of the connection, the one of the updates of the native app, and those of
 * changes of a document that the user left and the server does not take. After a longer loss the notice of the
 * connection is a button that opens the options.
 */
export function ConnectionIndicator() {
    useConnectionMonitor()
    return (
        <>
            <Notices />
            <LostWorkSpeech />
            <ConnectionOptionsDialog />
        </>
    )
}

const selectLeft = leftEntries()

function LostWorkSpeech() {
    return <LostWorkAnnouncer entries={useLostWorkStore(selectLeft)} />
}

function useNotices() {
    const lost = useLostWorkStore(selectLeft)
    const connection = useConnectionStateStore(s => s.state)
    const isStale = useConnectionStateStore(s => s.isStale)
    const updates = useUpdateStateStore(s => s.state)
    const closedReason = useUpdateStateStore(s => s.closedReason)
    const isFirstCheck = useUpdateStateStore(s => s.isFirstCheck)
    const update = updateNotice(updates, isStale, { closedReason, isFirstCheck })
    return { update, connection: connectionBeside(connection, update), lost }
}

/** One column, so that no notice covers the other one. */
function Notices() {
    const { update, connection, lost } = useNotices()
    const { top } = useDeviceInsets()
    // An open dialog makes the app inert, which would also hide the notices from a screen reader and block a press
    const inertExemptRef = useInertExempt()
    if (update === null && connection === 'hidden' && lost.length === 0) return null
    return (
        <OverlayPortal host="notices">
            <View
                ref={inertExemptRef}
                pointerEvents="box-none"
                className="absolute left-0 right-0 z-50 items-center gap-1 px-4"
                style={{ top: top + 8 }}
            >
                <UpdatePill notice={update} />
                <ConnectionPill state={connection} />
                <LostWorkNotices entries={lost} />
            </View>
        </OverlayPortal>
    )
}

function ConnectionPill({ state }: { state: ConnectionIndicatorState }) {
    const openOptions = useConnectionStateStore(s => s.openOptions)
    const iconColor = useThemeColor('warning')
    const host = useServerHost()
    if (state === 'hidden') return null

    const Icon = ICONS[state]
    const label = noticeLabel(state, canSwitchInPlace() ? host : null)
    const hasOptions = state === 'unreachable'
    return (
        <Pressable
            disabled={!hasOptions}
            onPress={openOptions}
            accessibilityRole={hasOptions ? 'button' : 'alert'}
            accessibilityLiveRegion="polite"
            accessibilityLabel={label}
            testID="connection-indicator"
            className="flex-row items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 shadow-sm"
        >
            <Icon size={14} color={iconColor} />
            <Text className="text-xs font-medium text-foreground">{label}</Text>
        </Pressable>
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
            // Not awaited: the server answered, and the client can first wait some seconds of its own
            renewSessionNow()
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
            openPage(CONNECT_HREF)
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
