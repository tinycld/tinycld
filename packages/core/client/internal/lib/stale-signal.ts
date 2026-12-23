const listeners = new Set<() => void>()

/**
 * A server refused the version of the app on a connection (close 4005). The module of the updates needs the `Db`, and the
 * `Db` makes the connection, so the connection cannot call that module itself.
 */
export function signalStale(): void {
    for (const listener of [...listeners]) listener()
}

export function subscribeStale(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}
