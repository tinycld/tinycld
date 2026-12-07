import type { ReactNode } from 'react'
import { Platform, View } from 'react-native'

let presses = 0
const listeners = new Set<() => void>()

/** How many presses the reader has made since the app started. */
export function readerPresses(): number {
    return presses
}

export function noteReaderPress(): void {
    presses += 1
    for (const listener of listeners) listener()
}

/** Calls `listener` after each press; for useSyncExternalStore with readerPresses. */
export function subscribeReaderPresses(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.addEventListener('pointerdown', noteReaderPress, true)
    document.addEventListener('keydown', noteReaderPress, true)
}

/**
 * On native, notes every touch that starts under it and takes none of them.
 * On web the document's capture listeners above do the same.
 */
export function ReaderPressCapture({ children }: { children: ReactNode }) {
    if (Platform.OS === 'web') return children
    return (
        <View
            className="flex-1"
            onStartShouldSetResponderCapture={() => {
                noteReaderPress()
                return false
            }}
        >
            {children}
        </View>
    )
}
