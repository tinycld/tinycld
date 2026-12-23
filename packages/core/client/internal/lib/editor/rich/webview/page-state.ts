import type { Editor } from '@tiptap/core'
import { richToolbarStateOf } from '../toolbar-state'

/** The state for the toolbar, with the field names that `deriveToolbarState` reads. */
export function pageStateOf(editor: Editor, generation: number) {
    const { currentLink, ...state } = richToolbarStateOf(editor)
    return {
        ...state,
        activeLink: currentLink,
        isFocused: editor.isFocused,
        isReady: true,
        generation,
    }
}
