import { log } from '@tinycld/core/client/lib/logger'

/** The name of a surface that edits, with the id of its record: `reply:<id>`, `note:<id>`. */
export type SurfaceId = string

export interface WarmSnapshot {
    holder: SurfaceId | null
    generation: number
    /** The editor is loaded and can be shown. A surface can take it before that. */
    ready: boolean
}

export interface WarmEditorStore {
    /**
     * Gives the editor to a surface, and returns the generation. `onHandover` runs when another surface takes the
     * editor, while this one still has it: that is the last moment at which it can read its text.
     *
     * The holder can call it again. That changes no generation, because a new one builds the editor again and the typed
     * text would go away.
     */
    acquire(surfaceId: SurfaceId, onHandover?: () => void): number
    /** Gives the editor back. False when the surface did not have it: one that lost the editor still unmounts. */
    release(surfaceId: SurfaceId): boolean
    holder(): SurfaceId | null
    generation(): number
    setReady(ready: boolean): void
    isReady(): boolean
    subscribe(listener: () => void): () => void
    getSnapshot(): WarmSnapshot
}

/** Which surface has the one editor of the app, and for which configuration the editor must be built. */
export function createWarmEditorStore(): WarmEditorStore {
    // One object until a change: `useSyncExternalStore` compares it by identity
    let snapshot: WarmSnapshot = { holder: null, generation: 0, ready: false }
    let tellHolder: (() => void) | undefined
    const listeners = new Set<() => void>()

    function change(next: Partial<WarmSnapshot>) {
        snapshot = { ...snapshot, ...next }
        for (const listener of [...listeners]) listener()
    }

    function handOver() {
        const tell = tellHolder
        tellHolder = undefined
        try {
            tell?.()
        } catch (error) {
            // The next surface must get the editor also then
            log.error('core.editor.warm.handover', error, { surfaceId: snapshot.holder })
        }
    }

    return {
        acquire(surfaceId, onHandover) {
            if (snapshot.holder !== surfaceId) {
                handOver()
                change({ holder: surfaceId, generation: snapshot.generation + 1 })
            }
            tellHolder = onHandover
            return snapshot.generation
        },
        release(surfaceId) {
            if (snapshot.holder !== surfaceId) return false
            tellHolder = undefined
            // A new generation, so that the editor that waits has no text and no undo history of this surface
            change({ holder: null, generation: snapshot.generation + 1 })
            return true
        },
        holder: () => snapshot.holder,
        generation: () => snapshot.generation,
        setReady(ready) {
            if (snapshot.ready !== ready) change({ ready })
        },
        isReady: () => snapshot.ready,
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        getSnapshot: () => snapshot,
    }
}
