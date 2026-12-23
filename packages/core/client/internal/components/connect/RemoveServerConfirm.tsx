import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useSavedServers } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { SavedServer } from '@tinycld/core/client/lib/servers'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'

/** The removal of a saved server, with a question before it. Give the result to `RemoveServerConfirm`. */
export function useServerRemoval() {
    const { remove } = useSavedServers()
    const [toRemove, setToRemove] = useState<SavedServer | null>(null)
    const cancel = () => setToRemove(null)
    const { mutate, isPending } = useMutation({ mutationFn: remove, onSettled: cancel })
    return {
        toRemove,
        request: setToRemove,
        cancel,
        confirm: () => {
            if (toRemove !== null) mutate(toRemove.origin)
        },
        isRemoving: isPending,
    }
}

// Native keeps a session for each server, and a removal ends it. A web page only forgets the address.
function removalMessage(server: SavedServer | null): string {
    if (server === null) return ''
    const effect = canSwitchInPlace()
        ? `This signs you out of ${server.label} on this device and removes it from your list.`
        : `This removes ${server.label} from your list in this browser.`
    return `${effect} Your account on that server is not changed.`
}

export function RemoveServerConfirm({ removal }: { removal: ReturnType<typeof useServerRemoval> }) {
    return (
        <ConfirmDialog
            isOpen={removal.toRemove !== null}
            onClose={removal.cancel}
            onConfirm={removal.confirm}
            title="Remove server?"
            message={removalMessage(removal.toRemove)}
            confirmLabel="Remove"
            isDestructive
            isSubmitting={removal.isRemoving}
            requiresServer={false}
        />
    )
}
