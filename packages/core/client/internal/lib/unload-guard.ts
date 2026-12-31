// The one question of the browser before a reload or a closed tab loses work. Each owner of such work adds a guard.

const guards = new Set<() => boolean>()
let isListening = false

function ask(event: BeforeUnloadEvent) {
    if ([...guards].some(isUnsaved => isUnsaved())) event.preventDefault()
}

/** The browser asks while `isUnsaved` answers true. The result ends it. */
export function guardUnload(isUnsaved: () => boolean): () => void {
    guards.add(isUnsaved)
    if (!isListening) {
        isListening = true
        globalThis.addEventListener?.('beforeunload', ask)
    }
    return () => {
        guards.delete(isUnsaved)
    }
}
