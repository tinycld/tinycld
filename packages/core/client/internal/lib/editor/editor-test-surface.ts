import { waitFor } from '@testing-library/react'
import type { LazyEditorHandle } from '@tinycld/core/client/components/editor/LazyEditor'
import {
    type LazyEditorProps,
    type LazyEditorSlots,
    useLazyEditor,
} from '@tinycld/core/client/components/editor/LazyEditor'
import type { Editor } from '@tiptap/core'
import { createElement } from 'react'
import { Text, View } from 'react-native'
import { expect } from 'vitest'

/** What a test reads and drives of one surface. */
export interface Probe {
    handle: LazyEditorHandle | null
    slots: LazyEditorSlots | null
}

export const newProbe = (): Probe => ({ handle: null, slots: null })

export type SurfaceProps = Partial<LazyEditorProps> & { surfaceId: string; probe: Probe }

/** A surface with real parts: the shared editor, its lease and the rules of `useLazyEditor`. */
export function TestSurface({ probe, ...props }: SurfaceProps) {
    const { body, handle } = useLazyEditor({
        readView: createElement(Text, null, `read ${props.surfaceId}`),
        value: '',
        contentFormat: 'markdown',
        editorOptions: {},
        canEdit: true,
        onCommit: () => {},
        renderEditor: slots => {
            probe.slots = slots
            return createElement(slots.EditorComponent)
        },
        ...props,
    })
    probe.handle = handle
    return createElement(View, { testID: props.surfaceId }, body)
}

/** The Tiptap editor on the page. Tiptap puts it on the element. */
export function liveEditor(root: ParentNode = document): Editor | null {
    const element = root.querySelector<HTMLElement & { editor?: Editor }>('.ProseMirror')
    return element?.editor ?? null
}

/** The editor of one surface, when it is there with the given text. */
export async function editorOf(surfaceId: string, text: string): Promise<Editor> {
    return waitFor(() => {
        const surface = document.querySelector(`[data-testid="${surfaceId}"]`)
        const editor = surface && liveEditor(surface)
        if (!editor) throw new Error(`${surfaceId} has no editor`)
        expect(editor.getText()).toBe(text)
        return editor
    })
}
