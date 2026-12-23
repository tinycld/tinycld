import type { BuiltEditor } from './BootedEditor'

/**
 * The editor as it is after its last render. It is a store and not a React context: the editor renders at each key press,
 * and only the surface that has it must render then.
 */
export interface BuiltEditorStore {
    get(): BuiltEditor | null
    set(built: BuiltEditor): void
    subscribe(listener: () => void): () => void
}

export function createBuiltEditorStore(): BuiltEditorStore {
    let current: BuiltEditor | null = null
    const listeners = new Set<() => void>()
    return {
        get: () => current,
        set(built) {
            current = built
            for (const listener of [...listeners]) listener()
        },
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
    }
}
