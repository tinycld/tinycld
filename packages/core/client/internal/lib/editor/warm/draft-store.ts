import { currentDb } from '@tinycld/core/client/lib/data'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { dropKeptTexts } from './kept-texts'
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
 * editor is async: a draft comes after the render that must show it.
 */
const useDraftState = create<DraftState>()(() => ({ drafts: {} }))
resetOnUserChange(useDraftState)

const draftOf = (surfaceId: SurfaceId) => useDraftState.getState().drafts[surfaceId]

function clear(surfaceId: SurfaceId): void {
    if (draftOf(surfaceId) === undefined) return
    const { [surfaceId]: _dropped, ...drafts } = useDraftState.getState().drafts
    useDraftState.setState({ drafts })
}

function stash(surfaceId: SurfaceId, content: string): void {
    // An empty draft would hide the placeholder
    if (content.trim() === '') {
        clear(surfaceId)
        return
    }
    if (draftOf(surfaceId) === content) return
    useDraftState.setState(({ drafts }) => ({ drafts: { ...drafts, [surfaceId]: content } }))
}

/**
 * Forgets each text of a surface, also one that a save still writes. Its owner calls it when it closes for good: a
 * draft has no other end. Never call it in `onCommit`: a text that the server refuses would not come back. Use
 * `clear` of `useDraftStore` there.
 */
export function dropSurfaceDraft(surfaceId: SurfaceId): void {
    clear(surfaceId)
    dropKeptTexts(surfaceId)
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
        clear,
        clearAll: () => useDraftState.setState({ drafts: {} }),
    }
}
