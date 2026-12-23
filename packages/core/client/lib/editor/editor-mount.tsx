import { carryIntoOverlays } from '@tinycld/core/client/ui/overlay/carried-contexts'
import type { EditorMount } from '@tinycld/core/shared/lib/editor/editor-mount-types'
import { createContext, type ReactNode, useContext } from 'react'

export type {
    EditorCapabilities,
    EditorIdentity,
    EditorMount,
    EditorRole,
    RealtimeCredential,
} from '@tinycld/core/shared/lib/editor/editor-mount-types'

const EditorMountContext = createContext<EditorMount | null>(null)
// A native sheet that the document opens reads the mount
carryIntoOverlays(EditorMountContext)

export function EditorMountProvider({
    value,
    children,
}: {
    value: EditorMount
    children: ReactNode
}) {
    return <EditorMountContext.Provider value={value}>{children}</EditorMountContext.Provider>
}

export function useEditorMount(): EditorMount {
    const mount = useContext(EditorMountContext)
    if (mount == null) {
        throw new Error('useEditorMount must be used within an EditorMountProvider')
    }
    return mount
}

// For a component that also shows outside an editor, such as the composer of a comment. With no mount it has no rule of
// an editor to read, and it must not stop the screen.
export function useEditorMountOptional(): EditorMount | null {
    return useContext(EditorMountContext)
}
