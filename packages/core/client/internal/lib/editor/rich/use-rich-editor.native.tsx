import type {
    EditorCommands,
    EditorHandle,
    EditorResult,
} from '@tinycld/core/client/lib/editor/types'
import { useMemo } from 'react'
import type { UseRichEditorOptions } from './options'
import { richToolbarStateOf } from './toolbar-state'

const nothing = () => {}

// Like the handle of an editor that is gone: an empty text here could be saved over a record
const noText = async (): Promise<never> => {
    throw new Error('this platform has no editor')
}

const HANDLE: EditorHandle = {
    getHTML: noText,
    getText: noText,
    getMarkdown: noText,
    setContent: nothing,
    setMarkdown: nothing,
    focus: nothing,
    clear: nothing,
    getSelection: async () => null,
}

const COMMANDS: EditorCommands = {
    toggleBold: nothing,
    toggleItalic: nothing,
    toggleUnderline: nothing,
    toggleBulletList: nothing,
    toggleOrderedList: nothing,
    toggleBlockquote: nothing,
    toggleHeading: nothing,
    setLink: nothing,
    removeLink: nothing,
    undo: nothing,
    redo: nothing,
}

const NoEditor = () => null

/** The native app has no editor yet. This one is never ready, so each surface keeps its read view. */
export function useRichEditor(_options: UseRichEditorOptions = {}): EditorResult {
    return useMemo(
        () => ({
            editor: HANDLE,
            EditorComponent: NoEditor,
            commands: COMMANDS,
            toolbarState: richToolbarStateOf(null),
            isReady: false,
        }),
        []
    )
}
