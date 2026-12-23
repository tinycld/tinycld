const listeners = new Set<() => void>()

/**
 * Calls `listener` before the native app starts again for an update: its JavaScript stops then, and the app does not
 * leave the front. The listener must end its work in the call. The result ends it.
 */
export function onAppRestart(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export function tellRestart(): void {
    for (const listener of [...listeners]) listener()
}
