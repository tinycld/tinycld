import { newId } from '@ferrobase/client'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { deviceDrafts, draftOwnerNow, dropDeviceDrafts, onDraftOfOtherTab } from './device-drafts'
import { dropKeptTexts, removeReplyCopy, setShowsOlder } from './kept-texts'
import type { SurfaceId } from './warm-editor-store'

export interface DraftStore {
    /** Keeps the text of a surface that did not save it. An empty text removes the draft. */
    stash(surfaceId: SurfaceId, content: string): void
    /** The draft stays: a surface can take the editor two times. */
    take(surfaceId: SurfaceId): string | null
    clear(surfaceId: SurfaceId): void
    clearAll(): void
}

interface DraftState {
    drafts: Readonly<Record<SurfaceId, string>>
}

/**
 * The texts that a surface did not save, such as a reply that someone began. It is a store, because the read of the
 * editor is async: a draft comes after the render that must show it. The device has a copy of each, for the next start.
 */
const useDraftState = create<DraftState>()(() => ({ drafts: {} }))
resetOnUserChange(useDraftState)

const draftOf = (surfaceId: SurfaceId) => useDraftState.getState().drafts[surfaceId]

function setDraft(surfaceId: SurfaceId, content: string | null): void {
    const { [surfaceId]: before, ...others } = useDraftState.getState().drafts
    if (before === (content ?? undefined)) return
    useDraftState.setState({
        drafts: content === null ? others : { ...others, [surfaceId]: content },
    })
}

/** Takes over the draft that the device has for a surface. */
export function loadDraft(surfaceId: SurfaceId): void {
    const owner = draftOwnerNow()
    if (!owner) return
    // The id is not known here, and a box has one draft
    const stored = deviceDrafts.read(owner, { kind: 'reply', surfaceId, id: '' })
    setDraft(surfaceId, stored?.text ?? null)
    setShowsOlder(surfaceId, stored?.isOlder ?? false)
}

function loadAll(): void {
    const owner = draftOwnerNow()
    if (!owner) return
    for (const { kind, surfaceId, text, isOlder } of deviceDrafts.list(owner)) {
        if (kind !== 'reply') continue
        setDraft(surfaceId, text)
        setShowsOlder(surfaceId, isOlder)
    }
}

subscribeDb(loadAll)
loadAll()
onDraftOfOtherTab(({ kind, surfaceId }) => {
    if (kind === 'reply') loadDraft(surfaceId)
})

export function clearDraft(surfaceId: SurfaceId): void {
    setDraft(surfaceId, null)
    setShowsOlder(surfaceId, false)
    const owner = draftOwnerNow()
    if (owner) removeReplyCopy(owner, surfaceId)
}

function stash(surfaceId: SurfaceId, content: string): void {
    // An empty draft would hide the placeholder
    if (content.trim() === '') {
        clearDraft(surfaceId)
        return
    }
    setDraft(surfaceId, content)
    setShowsOlder(surfaceId, false)
    const owner = draftOwnerNow()
    if (!owner) return
    deviceDrafts.write(owner, {
        kind: 'reply',
        surfaceId,
        id: newId(),
        html: '',
        text: content,
        began: { value: '', written: null },
        at: Date.now(),
        isOlder: false,
    })
}

/**
 * Forgets each text of a surface, also one that a save still writes, and the copies on the device. Its owner calls it
 * when it closes for good. Never call it in `onCommit`: a text that the server refuses would not come back. Use `clear`
 * of `useDraftStore` there.
 */
export function dropSurfaceDraft(surfaceId: SurfaceId): void {
    clearDraft(surfaceId)
    dropKeptTexts(surfaceId)
    dropDeviceDrafts(surfaceId)
}

/** For code with no component. A component uses `useDraft`. */
export function subscribeToDrafts(listener: () => void): () => void {
    return useDraftState.subscribe(listener)
}

export function useDraft(surfaceId: SurfaceId): string | null {
    return useDraftState(state => state.drafts[surfaceId] ?? null)
}

/**
 * The drafts for callbacks and effects. It belongs to the user of now: a read of the editor that ends after a change of
 * the user must not put the text in front of the next user.
 */
export function createDraftStore(): DraftStore {
    const owner = currentDb()?.key
    return {
        stash(surfaceId, content) {
            if (currentDb()?.key === owner) stash(surfaceId, content)
        },
        take: surfaceId => draftOf(surfaceId) ?? null,
        clear: clearDraft,
        clearAll() {
            for (const surfaceId of Object.keys(useDraftState.getState().drafts)) {
                clearDraft(surfaceId)
            }
        },
    }
}
