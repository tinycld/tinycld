import { useFileDrop } from '@tinycld/core/client/lib/file-drop/use-file-drop'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface DropZoneProps {
    children: ReactNode
    /** Gets the dropped files, never an empty list. `useFileDrop` tells what happens with a folder. */
    onDrop: (files: File[]) => void
    isEnabled: boolean
    /** The text of the overlay while files are over the zone. */
    label?: string
    testID?: string
}

/**
 * A part of a page that takes files from the computer of the user. On native it only shows its children. **A drop needs a
 * pointer, so the caller also has a button for the same action,** for example one that calls `pickFiles`.
 */
export function DropZone({
    children,
    onDrop,
    isEnabled,
    label = 'Drop files to upload',
    testID,
}: DropZoneProps) {
    const { isDragging, dropRef } = useFileDrop({ onFiles: onDrop, isEnabled })
    return (
        <View ref={dropRef} testID={testID} className="relative min-h-0 flex-1">
            {children}
            <DropOverlay isVisible={isDragging} label={label} />
        </View>
    )
}

function DropOverlay({ isVisible, label }: { isVisible: boolean; label: string }) {
    if (!isVisible) return null
    return (
        // Opaque: the texts and buttons below it would show through the label. Hidden from a screen reader, because the
        // user holds a drag with the pointer. With pointer events, it would take the drag from the parts below it.
        <View
            aria-hidden
            pointerEvents="none"
            className="absolute inset-0 z-50 items-center justify-center rounded-xl border-2 border-dashed border-primary bg-accent p-4"
        >
            <Text className="text-center text-xl font-semibold text-accent-foreground">
                {label}
            </Text>
        </View>
    )
}
