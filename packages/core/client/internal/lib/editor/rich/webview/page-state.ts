import { type Editor, getMarkAttributes, isMarkActive } from '@tiptap/core'
import { EditorState, type Selection } from '@tiptap/pm/state'
import { richToolbarStateOf } from '../toolbar-state'

/**
 * The state for the toolbar, with the field names that `deriveToolbarState` reads. The link is the one of `selection`,
 * which the link dialog changes. After a menu, that is not the caret of the editor.
 */
export function pageStateOf(
    editor: Editor,
    generation: number,
    selection: Selection = editor.state.selection
) {
    const { currentLink: _, isLinkActive: __, ...state } = richToolbarStateOf(editor)
    const { doc, schema } = editor.state
    const selected = EditorState.create({ doc, selection })
    const href: unknown = getMarkAttributes(selected, schema.marks.link).href
    return {
        ...state,
        isLinkActive: isMarkActive(selected, schema.marks.link),
        activeLink: typeof href === 'string' ? href : null,
        isFocused: editor.isFocused,
        isReady: true,
        generation,
    }
}
