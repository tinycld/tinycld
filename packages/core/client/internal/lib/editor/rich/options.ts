import type { TriggerConfig } from '@tinycld/core/client/lib/editor/rich/triggers'
import type { EditorTypeScale } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import type { RichEditorCollabOptions } from './extensions'

export type { EditorTypeScale, RichEditorCollabOptions }

/** How `initialContent` is interpreted and what `setContent` accepts. */
export type EditorContentFormat = 'html' | 'markdown'

export interface UseRichEditorOptions {
    /**
     * Starting content, in `contentFormat`.
     *
     * Ignored under collaboration, where the Yjs document is the source of
     * truth: the markdown extension mutates `options.content` in
     * `onBeforeCreate`, so every joining client would re-apply it and duplicate
     * the document. The server seeds collaborative documents instead.
     */
    initialContent?: string
    contentFormat?: EditorContentFormat
    placeholder?: string
    autofocus?: boolean
    /** False renders a read-only editor — the client mirror of a write gate. */
    editable?: boolean
    /** Extra classes for the wrapping view (web). */
    containerClassName?: string
    /**
     * Minimum height of the editing surface, in px.
     *
     * Needed because `containerClassName` is WEB-ONLY: a WebView has no
     * intrinsic height and reports its own once the page measures itself, so
     * the caller's `min-h-[60px]` did nothing on native and the composer
     * collapsed to a one-line sliver until the first measurement arrived.
     * Express the floor here and both platforms honour it.
     */
    minHeight?: number
    /** Hard character ceiling; typing stops here rather than failing on save. */
    characterLimit?: number
    /**
     * The surface's type scale, in px.
     *
     * The editor and the read view swap places on a tap, so ANY difference
     * between them reflows the prose under the caret at the moment someone
     * starts editing. Both sides therefore derive from one source: pass
     * `editorScaleFor(purpose)`, whose numbers come from the same
     * `markdownScale(purpose)` the renderer uses.
     *
     * Headings and block spacing are included, not just the base, because the
     * surfaces genuinely differ in more than size — a comment CAPS its headings
     * near body text and spaces tightly, while a description scales them like a
     * document. Omitted entirely, the sheet keeps the description's values.
     */
    scale?: EditorTypeScale
    /** ⌘/Ctrl+Enter handler. See SubmitShortcut for why this is not a DOM listener. */
    onSubmitShortcut?: () => void
    /**
     * Escape handler. Return true when handled: the key then does not reach the
     * page around the editor. The open list of a trigger takes the key first.
     * So does an open dialog: with the editor in a dialog, Escape closes the
     * dialog, and this does not run.
     *
     * `LazyEditor` ends its edit with Escape, unless this returns true.
     */
    onEscape?: () => boolean
    /** The name of the editor for a screen reader. */
    accessibilityLabel?: string
    /**
     * Focus/blur of the editing surface itself, not the container view.
     *
     * Drives chrome that should only appear while someone is writing — a
     * formatting toolbar, a focused border. On native these fire from the
     * WebView's own focus state relayed over the bridge, so both platforms
     * agree on what "focused" means.
     */
    onFocus?: () => void
    onBlur?: () => void
    /**
     * Receives image files dropped or pasted onto the editor, with the
     * ProseMirror position they should land at (the drop point, or the caret
     * for a paste). The caller owns upload + insertion — this hook must not
     * know where files go.
     *
     * The other files of a drop go to the DropZone around the editor. With no
     * zone, and for a paste, a message names them. One image beside a text in
     * HTML is only a picture of that text, so it does not come here. The table
     * at `shareFiles` has each case.
     *
     * Web only: the page of the native editor cannot send a file, so there a
     * message names the images too.
     */
    onImageDrop?: (files: File[], pos: number) => void
    /** Native WebView chrome color. Web themes through CSS custom properties. */
    theme?: { backgroundColor?: string }
    /** Binds this editor to a shared document. See RichEditorCollabOptions. */
    collab?: RichEditorCollabOptions
    /**
     * Character-triggered autocompletes (e.g. `@` mentions). Handled inside the
     * shared extension builder so web and the native WebView behave identically
     * — see triggers.ts.
     */
    triggers?: TriggerConfig[]
    /**
     * Publishes this editor's handle so a host-drawn overlay (a native trigger
     * popover) can anchor to it. Native-only; web popovers position from the
     * DOM and ignore it.
     *
     * Must be unique PER EDITOR. A screen can mount an editor for the text of a
     * record and one for a comment on it, so a key from the record alone would
     * anchor one's popover to the other's WebView.
     */
    overlayKey?: string
    /**
     * Configuration generation, for a reused (shared) editor.
     *
     * Bumping this fully reconstructs the editor in place instead of mounting a
     * new one: native re-initializes the WebView page (a stage-two
     * reconstruction), web tears down and rebuilds the in-process Tiptap. Either
     * way nothing survives the swap — new schema, new undo stack, new selection
     * — which is what makes handing one instance between surfaces safe.
     *
     * Omitted by ordinary consumers, which mount and destroy their own editor.
     */
    generation?: number
}
