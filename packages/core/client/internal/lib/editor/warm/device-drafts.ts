import { getKeyValueStorage, storedKeys } from '@tinycld/core/client/internal/lib/key-value-storage'
import { onOtherTabChange } from '@tinycld/core/client/internal/lib/other-tabs'
import { currentDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { subscribeUsers } from '@tinycld/core/client/lib/session'
import {
    createDraftStorage,
    type DraftOwner,
    type DraftPlace,
    type KeyValues,
} from './draft-storage'
import type { SurfaceId } from './warm-editor-store'

function openStorage(): KeyValues {
    const store = getKeyValueStorage()
    return {
        keys: storedKeys,
        getItem: key => store.getItem(key),
        setItem: (key, value) => store.setItem(key, value),
        removeItem: key => store.removeItem(key),
    }
}

/** The drafts of this device. The root of the app loads this file, so a sign-out on each page removes them. */
export const deviceDrafts = createDraftStorage(openStorage, name =>
    log.warn('core.editor.draft', 'the device does not store a text that is not saved', { name })
)
deviceDrafts.clean()
subscribeUsers(deviceDrafts.setUser)

/**
 * The person of now, for the drafts. The `key` of a `Db` is another one after a new connection, and the person is the
 * same. During an impersonation the user of the server is another one than this, so the storage takes and gives nothing.
 */
export function draftOwnerNow(): DraftOwner | null {
    const db = currentDb()
    return db && { url: db.url, userId: db.userId }
}

/** Calls `listener` when another tab changes a draft of the user of now. The place of a message has its id. */
export function onDraftOfOtherTab(listener: (place: DraftPlace) => void): void {
    onOtherTabChange(key => {
        const owner = draftOwnerNow()
        const place = owner && deviceDrafts.placeOf(owner, key)
        if (place) listener(place)
    })
}

/** The ids of the edits that are open in this page. Their text is in the editor, so it is no draft for this page. */
export const openEdits = new Set<string>()

const dropListeners = new Set<(surfaceId: SurfaceId) => void>()

/** Calls `listener` when the owner of a surface drops its texts for good. An open edit then stores nothing more. */
export function onSurfaceDrop(listener: (surfaceId: SurfaceId) => void): () => void {
    dropListeners.add(listener)
    return () => {
        dropListeners.delete(listener)
    }
}

export function dropDeviceDrafts(surfaceId: SurfaceId): void {
    for (const listener of [...dropListeners]) listener(surfaceId)
    const owner = draftOwnerNow()
    if (owner) deviceDrafts.removeSurface(owner, surfaceId)
}
