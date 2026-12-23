import { useCallback, useSyncExternalStore } from 'react'

/** What a popover needs of the native editor that it belongs to. */
export interface EditorOverlayHandle {
    /** Gets the answers. It has the commands of the WebView, and it cannot measure. */
    webViewRef: unknown
    /** The view around the WebView, which gives the place on the screen. Without it no popover shows. */
    measureRef?: unknown
    editorInstanceId: string
}

// A popover is not below its editor in the tree, so no React context reaches it
const handles = new Map<string, EditorOverlayHandle>()
const listeners = new Set<() => void>()

function emit(): void {
    for (const listener of listeners) listener()
}

/**
 * Makes an editor known under a key, and returns the function that takes it away. Each editor on the screen needs a key
 * of its own: with a shared one, a popover shows at the wrong editor.
 */
export function registerEditorOverlay(key: string, handle: EditorOverlayHandle): () => void {
    handles.set(key, handle)
    emit()
    return () => {
        // The next editor can register before the cleanup of this one
        if (handles.get(key) !== handle) return
        handles.delete(key)
        emit()
    }
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** The editor of a key, or null until it mounts. */
export function useEditorOverlay(key: string | undefined): EditorOverlayHandle | null {
    const getSnapshot = useCallback(() => (key ? (handles.get(key) ?? null) : null), [key])
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Only for tests. */
export function resetEditorOverlayRegistry(): void {
    handles.clear()
    listeners.clear()
}
