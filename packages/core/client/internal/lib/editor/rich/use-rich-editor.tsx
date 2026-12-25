import { tellNotAdded } from '@tinycld/core/client/internal/lib/file-drop/drop-messages'
import { notAddedOf } from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import {
    addDropEditor,
    passOnFiles,
} from '@tinycld/core/client/internal/lib/file-drop/file-drop-controller'
import { subscribeDb } from '@tinycld/core/client/lib/data'
import type { TriggerConfig } from '@tinycld/core/client/lib/editor/rich/triggers'
import { focusEditor } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
import type { EditorCommands } from '@tinycld/core/client/lib/editor/types'
import { log } from '@tinycld/core/client/lib/logger'
import { editorScaleVars } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import type { Slice } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { type Editor, EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react'
import { useEffect, useInsertionEffect, useMemo, useRef } from 'react'
import { View, type ViewInstance } from 'react-native'
import { AuthedImageView } from './AuthedImageView'
import { createDocumentSteps, type StartMemory } from './document-steps'
import { EDITOR_COLORS } from './editor-colors'
import { commandsOf } from './editor-commands'
import {
    EDITOR_CONTENT_STYLES,
    EDITOR_SCOPE_CLASS,
    scopeEditorStyles,
} from './editor-content-styles'
import { EscapeKey } from './escape-key'
import { buildRichEditorExtensions } from './extensions'
import {
    hasText,
    isDragOfOtherFiles,
    isDragOfText,
    shareFiles,
    withoutLocalPictures,
} from './extract-image-files'
import { EditorGoneError, type RichEditorHandle, type RichEditorResult } from './handle'
import { useLinkShortcutListeners } from './link-shortcut-listeners'
import { mentionsAsText, resetMentionLabels, setMentionLabels } from './mention-node'
import type { UseRichEditorOptions } from './options'
import { richToolbarStateOf } from './toolbar-state'
import { isUnreadable } from './unreadable-text'

// Outside the hook, because a new value would build the editor again at each render
const IMAGE_NODE_VIEW = ReactNodeViewRenderer(AuthedImageView)

// The labels are the names of the people that the last user can see
subscribeDb(resetMentionLabels)

/**
 * What the editors of one generation share. A caller gives new callbacks at each render, and an editor that took them as
 * they are would be built again at each render. So the editor reads the ones of now from here. An editor of an older
 * generation keeps its own, so its last events do not reach the next surface.
 */
interface Live {
    generation: number
    options: UseRichEditorOptions
    /** The last text and caret, for the next editor of the same generation. */
    state: EditorState | null
    isFocused: boolean
    /** The caret that the next editor takes over when it is on the page. */
    caret: { from: number; to: number; isFocused: boolean } | null
    /** The start of the edit. The editors of one generation share it. */
    memory: StartMemory
}

interface Build {
    live: Live
    extensions: ReturnType<typeof buildRichEditorExtensions>
}

/**
 * The configuration that an editor was built for. Tiptap makes the new editor in an effect, so the render before it
 * still returns the old one, which is about to end.
 */
const BUILT_FOR = new WeakMap<Editor, Build>()

const liveOf = (editor: Editor) => BUILT_FOR.get(editor)?.live

/** The trigger in the way that an extension needs it: its parts are read when they are used. */
const liveTrigger = (live: Live, id: string, char: string): TriggerConfig => {
    const current = () => live.options.triggers?.find(trigger => trigger.id === id)
    return {
        id,
        char,
        get allItems() {
            return current()?.allItems ?? []
        },
        get limit() {
            return current()?.limit
        },
        get insertTemplate() {
            return current()?.insertTemplate ?? ''
        },
        get insertsMentionNode() {
            return current()?.insertsMentionNode
        },
        onStateChange: state => current()?.onStateChange(state),
    }
}

/** The first content. An editor that replaces one of the same generation takes over the text that the user typed. */
function firstContentOf(live: Live) {
    const { collab, initialContent } = live.options
    // The shared document has the text. Each client that put it in here would add it one more time.
    if (collab) return undefined
    if (live.state === null) return initialContent ?? ''
    const { from, to } = live.state.selection
    live.caret = { from, to, isFocused: live.isFocused }
    return mentionsAsText(live.state.doc.toJSON())
}

/** An editor has no visible label of its own, and its placeholder is not one. */
const nameOf = ({ accessibilityLabel }: UseRichEditorOptions): Record<string, string> =>
    accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}

const takesImages = ({ options }: Live) => options.onImageDrop !== undefined

/** True when the editor must put nothing in its text itself. */
function dropFiles(live: Live, view: EditorView, event: DragEvent, slice: Slice): boolean {
    const { dataTransfer } = event
    if (!dataTransfer || isDragOfText(view, dataTransfer)) return false
    const share = shareFiles(dataTransfer, slice, takesImages(live))
    if (!share) return false
    const { images, rest, keepsContent } = share
    // Nothing here is for the editor, so the page gets the event itself. `addDropEditor` has the message. With a text or
    // an old drag, ProseMirror would take the event, also when it puts nothing in the text.
    if (images.length === 0 && slice.size === 0 && !hasText(dataTransfer)) return false
    event.preventDefault()
    // The page would attach the image too
    event.stopPropagation()
    if (images.length > 0) {
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        live.options.onImageDrop?.(images, at?.pos ?? view.state.selection.from)
    }
    passOnFiles(event, rest)
    return !keepsContent
}

/** True when the editor must put nothing in its text itself. */
function pasteFiles(live: Live, view: EditorView, event: ClipboardEvent, slice: Slice): boolean {
    const share = event.clipboardData && shareFiles(event.clipboardData, slice, takesImages(live))
    if (!share) return false
    const { images, rest, keepsContent } = share
    if (images.length > 0) live.options.onImageDrop?.(images, view.state.selection.from)
    // No zone takes a paste
    tellNotAdded(notAddedOf(rest))
    return !keepsContent
}

/**
 * The rich text editor. One schema and one set of commands serve the text in HTML, the text in Markdown and the shared
 * document.
 */
export function useRichEditor(options: UseRichEditorOptions = {}): RichEditorResult {
    const {
        contentFormat = 'html',
        placeholder,
        autofocus,
        editable = true,
        characterLimit,
        generation = 0,
        onSubmitShortcut,
        collab,
        triggers,
    } = options

    const live = useMemo<Live>(
        () => ({
            generation,
            options: {},
            state: null,
            isFocused: false,
            caret: null,
            memory: { start: null },
        }),
        [generation]
    )
    live.options = options

    // The names of the people come later than the text, and they change. The editor is not built again for them.
    useEffect(() => {
        for (const { id, allItems, insertsMentionNode } of triggers ?? []) {
            if (insertsMentionNode) setMentionLabels(id, allItems)
        }
    }, [triggers])

    // Each value below builds the editor again when it changes, so none of them is an object of the caller
    const linkShortcut = useLinkShortcutListeners()
    const triggerKeys = JSON.stringify(
        triggers?.map(({ id, char, insertsMentionNode }) => [id, char, insertsMentionNode]) ?? []
    )
    const hasSubmitShortcut = onSubmitShortcut !== undefined
    const sharedDocument = collab?.document
    const field = collab?.field
    const isCollab = collab !== undefined
    const build = useMemo<Build>(() => {
        const keys: [string, string][] = JSON.parse(triggerKeys)
        const extensions = buildRichEditorExtensions({
            placeholder,
            characterLimit,
            triggers: keys.map(([id, char]) => liveTrigger(live, id, char)),
            imageNodeView: IMAGE_NODE_VIEW,
            onSubmitShortcut: hasSubmitShortcut
                ? () => live.options.onSubmitShortcut?.()
                : undefined,
            onLinkShortcut: linkShortcut.fire,
            onMarkdownError: (error, extra) => log.error('core.editor.markdown', error, extra),
            // The user and the awareness come later than the document. They are read here, and a change of them does not
            // build the editor again: that would take the caret away.
            collab:
                sharedDocument && field
                    ? { ...live.options.collab, document: sharedDocument, field }
                    : undefined,
        })
        const escapeKey = EscapeKey.configure({
            onEscape: () => live.options.onEscape?.() ?? false,
        })
        return { live, extensions: [...extensions, escapeKey] }
    }, [
        live,
        placeholder,
        characterLimit,
        triggerKeys,
        hasSubmitShortcut,
        linkShortcut,
        sharedDocument,
        field,
    ])

    const tiptapEditor = useEditor(
        {
            extensions: build.extensions,
            onBeforeCreate: ({ editor }) => {
                BUILT_FOR.set(editor, build)
            },
            onTransaction: ({ editor }) => {
                const ownLive = liveOf(editor)
                if (!ownLive) return
                ownLive.state = editor.state
                ownLive.isFocused = editor.isFocused
            },
            // The toolbar state below comes from the render
            shouldRerenderOnTransaction: true,
            // Tiptap copies the options only when it makes an editor
            get content() {
                return firstContentOf(live)
            },
            get contentType() {
                const isMarkdown = contentFormat === 'markdown' && !isCollab && live.state === null
                return isMarkdown ? ('markdown' as const) : undefined
            },
            editable,
            autofocus: autofocus && live.state === null ? 'end' : false,
            onFocus: ({ editor }) => liveOf(editor)?.options.onFocus?.(),
            onBlur: ({ editor }) => liveOf(editor)?.options.onBlur?.(),
            editorProps: {
                // For a test or a style sheet: the editor is bound to a shared document. An editor is bound from the
                // moment it is on the page, so "false" means a text of its own.
                attributes: {
                    'data-collab-ready': sharedDocument && field ? 'true' : 'false',
                    role: 'textbox',
                    'aria-multiline': 'true',
                    ...nameOf(options),
                },
                // ProseMirror takes each drag. "true" keeps it away from this one, and the event goes on to the page.
                handleDOMEvents: {
                    dragenter: (_, event) => isDragOfOtherFiles(event, takesImages(live)),
                    dragover: (_, event) => isDragOfOtherFiles(event, takesImages(live)),
                },
                handleDrop: (view, event, slice) => dropFiles(live, view, event, slice),
                handlePaste: (view, event, slice) => pasteFiles(live, view, event, slice),
                transformPastedHTML: withoutLocalPictures,
            },
        },
        // A new generation is a new editor: the next surface gets no text, no undo history and no caret of this one.
        // `editable` is not here, because the right to write comes after the first render, and a new editor loses the
        // caret.
        [build]
    )

    const current =
        tiptapEditor && !tiptapEditor.isDestroyed && BUILT_FOR.get(tiptapEditor) === build
            ? tiptapEditor
            : null

    useEffect(() => {
        if (current && current.isEditable !== editable) current.setEditable(editable)
    }, [current, editable])

    const editor = useMemo(() => handleOf(tiptapEditor, isCollab), [tiptapEditor, isCollab])
    const commands = useMemo<EditorCommands>(
        () => ({
            ...commandsOf(tiptapEditor),
            subscribeLinkShortcut: linkShortcut.subscribe,
        }),
        [tiptapEditor, linkShortcut]
    )
    const EditorComponent = useMemo(
        () =>
            function RichEditor() {
                return <RichEditorContent editor={tiptapEditor} live={live} />
            },
        [tiptapEditor, live]
    )
    return {
        editor,
        EditorComponent,
        commands,
        toolbarState: richToolbarStateOf(current),
        isReady: current !== null,
    }
}

/** On the web each step runs in the call, so no key press can come between two of them. */
function handleOf(tiptapEditor: Editor, isCollab: boolean): RichEditorHandle {
    const memory = liveOf(tiptapEditor)?.memory ?? { start: null }
    memory.start ??= tiptapEditor.state.doc
    const steps = createDocumentSteps(tiptapEditor, memory)
    // An empty text for an editor that is gone would be saved over the text of a record
    const readable = () => {
        if (tiptapEditor.isDestroyed) throw new EditorGoneError()
        return tiptapEditor
    }
    const writable = (method: string) => {
        if (tiptapEditor.isDestroyed) return null
        if (!isCollab) return tiptapEditor
        log.debug('core.editor.rich', 'a shared document has its text from the server', { method })
        return null
    }
    return {
        getHTML: async () => readable().getHTML(),
        getText: async () => readable().getText(),
        getMarkdown: async () => steps.write('markdown', readable().state.doc),
        setContent: html => {
            if (writable('setContent')?.commands.setContent(html)) steps.markStart()
        },
        setMarkdown: markdown => {
            const editor = writable('setMarkdown')
            if (editor?.commands.setContent(markdown, { contentType: 'markdown' })) {
                steps.markStart()
            }
        },
        clear: () => {
            if (writable('clear')?.commands.clearContent()) steps.markStart()
        },
        focus: position => {
            if (!tiptapEditor.isDestroyed) focusEditor(tiptapEditor, position)
        },
        getSelection: async () => {
            if (tiptapEditor.isDestroyed) return null
            const { from, to } = tiptapEditor.state.selection
            return { from, to }
        },
        readStart: async format => {
            readable()
            return steps.write(format, steps.start())
        },
        // `isLast` has no use here: the next surface has the editor in the same step
        readToSave: format => {
            // Each part can fail alone
            const read = async (part: typeof format) => steps.write(part, readable().state.doc)
            const texts = { text: read(format), html: read('html') }
            if (!tiptapEditor.isDestroyed) steps.markStart()
            return texts
        },
        replaceStart: async (html, format, unreadable) => {
            readable()
            if (!writable('replaceStart')) return { text: null, hasTyped: false }
            return steps.replaceStart(html, format, unreadable)
        },
        readNow: format => {
            if (tiptapEditor.isDestroyed || isCollab) return null
            const { doc } = tiptapEditor.state
            const html = steps.writeOrNull('html', doc)
            return html === null ? null : { html, text: steps.writeOrNull(format, doc) }
        },
        isUnreadable: () => !tiptapEditor.isDestroyed && isUnreadable(tiptapEditor.state.doc),
        onChange: listener => {
            tiptapEditor.on('update', listener)
            return () => {
                tiptapEditor.off('update', listener)
            }
        },
    }
}

const STYLE_TAG_ID = 'tinycld-rich-editor-styles'

/** One style sheet for all editors of the page. Its selectors hold only below the class of `RichEditorContent`. */
function addContentStyles() {
    if (document.getElementById(STYLE_TAG_ID)) return
    const style = document.createElement('style')
    style.id = STYLE_TAG_ID
    style.textContent = scopeEditorStyles(EDITOR_CONTENT_STYLES)
    document.head.append(style)
}

// Tokens and not their values, so that they are right in light, in dark and in a part of the page with its own theme
const COLOR_VARIABLES = Object.fromEntries(
    Object.entries(EDITOR_COLORS).map(([name, token]) => [name, `var(${token})`])
)

/** Puts the caret back when this editor replaced one that the user was typing in. */
function takeOverCaret(editor: Editor, live: Live) {
    const { caret } = live
    live.caret = null
    if (!caret || editor.isDestroyed) return
    const end = editor.state.doc.content.size
    const { from, to } = caret
    editor.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) })
    if (caret.isFocused) editor.view.dom.focus({ preventScroll: true })
}

function RichEditorContent({ editor, live }: { editor: Editor; live: Live }) {
    const { containerClassName, minHeight, scale } = live.options
    useInsertionEffect(addContentStyles, [])
    useEffect(() => takeOverCaret(editor, live), [editor, live])
    const box = useRef<ViewInstance>(null)
    useEffect(() => {
        // On the web, a `View` is an element of the page
        const element: unknown = box.current
        return element instanceof HTMLElement ? addDropEditor(element) : undefined
    }, [])

    const style = {
        ...COLOR_VARIABLES,
        ...editorScaleVars(scale),
        ...(minHeight === undefined ? {} : { minHeight }),
    }
    return (
        <View
            ref={box}
            className={`${EDITOR_SCOPE_CLASS} ${containerClassName ?? ''}`}
            style={style}
        >
            <EditorContent editor={editor} />
        </View>
    )
}
