import type { EditorHandle, EditorResult } from '@tinycld/core/client/lib/editor/types'
import type { EditorContentFormat } from './options'

/** The editor is not there any more. On native its page stopped, and it can come back. */
export class EditorGoneError extends Error {
    constructor() {
        super('the editor is gone')
    }
}

export interface Replaced {
    text: string | null
    hasTyped: boolean
    /** Nothing changed: the user typed, and an unreadable text cannot stand beside another one. */
    isRefused?: boolean
}

export interface TextsToSave {
    text: Promise<string>
    /** The same text as HTML. It can be there when `text` fails: Markdown cannot hold each text. */
    html: Promise<string>
}

export interface TextNow {
    html: string
    /** Null when the format cannot hold the text. */
    text: string | null
}

/**
 * What an edit does with the text of the editor. The user can type at each moment, and on native an answer of the editor
 * comes later. So each function is one step in the editor, and no key press is lost between two steps.
 *
 * The start is the text that the editor got last: when it was built, at the last read for a save, or at a replace.
 */
export interface RichEditorHandle extends EditorHandle {
    getMarkdown(): Promise<string>
    setMarkdown(markdown: string): void
    /** The start, as the editor writes it. It has nothing that the user typed since. */
    readStart(format: EditorContentFormat): Promise<string>
    /**
     * The text of now, which is then the start. `isLast`: another surface takes the editor. What the user types after
     * this read goes to that surface. When the page of a native editor stopped, it is the last text that the app got.
     * Null when the editor was never there, so nobody typed in it.
     */
    readToSave(format: EditorContentFormat, isLast: boolean): TextsToSave | null
    /**
     * Puts `html` in the place of the start, and what the user typed since then behind it. `text` is the new start, or
     * null when Markdown cannot hold it. The caret is behind the typed text, or else at the end. `unreadable`: the
     * Markdown of a text for which `isUnreadable` was true. It takes the place of `html`, and nobody can edit it again.
     */
    replaceStart(html: string, format: EditorContentFormat, unreadable?: string): Promise<Replaced>
    /**
     * The text of now, in the call: the app can stop after it. On native it is the last text that the page sent, which can
     * be 200 ms old. Null when there is none, and for a shared document. It does not change the start.
     */
    readNow(format: EditorContentFormat): TextNow | null
    /** The Markdown is too complex for the editor: it shows as it is, and nothing can change it or take its place. */
    isUnreadable(): boolean
    /** Calls `listener` after each change of the text. The result ends it. */
    onChange(listener: () => void): () => void
}

export interface RichEditorResult extends EditorResult {
    editor: RichEditorHandle
}
