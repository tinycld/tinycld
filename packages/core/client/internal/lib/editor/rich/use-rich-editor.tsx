import { subscribeDb } from '@tinycld/core/client/lib/data'
import type { TriggerConfig } from '@tinycld/core/client/lib/editor/rich/triggers'
import type {
    EditorCommands,
    EditorHandle,
    EditorResult,
} from '@tinycld/core/client/lib/editor/types'
import { log } from '@tinycld/core/client/lib/logger'
import { editorScaleVars } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { type Editor, EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react'
import { useEffect, useInsertionEffect, useMemo } from 'react'
import { View } from 'react-native'
import { AuthedImageView } from './AuthedImageView'
import {
    EDITOR_CONTENT_STYLES,
    EDITOR_SCOPE_CLASS,
    scopeEditorStyles,
} from './editor-content-styles'
import { getEditorMarkdown } from './editor-markdown'
import { EscapeKey } from './escape-key'
import { buildRichEditorExtensions } from './extensions'
import { extractImageFilesFromDrop, extractImageFilesFromPaste } from './extract-image-files'
import { useLinkShortcutListeners } from './link-shortcut-listeners'
import { mentionsAsText, resetMentionLabels, setMentionLabels } from './mention-node'
import type { UseRichEditorOptions } from './options'
import { richToolbarStateOf } from './toolbar-state'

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

function dropImages(live: Live, view: EditorView, event: DragEvent): boolean {
    const { onImageDrop } = live.options
    const files = onImageDrop ? extractImageFilesFromDrop(event) : []
    // Another file goes up to the page, which can attach it
    if (!onImageDrop || files.length === 0) return false
    event.preventDefault()
    // The page would attach the image too
    event.stopPropagation()
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
    onImageDrop(files, at?.pos ?? view.state.selection.from)
    return true
}

function pasteImages(live: Live, view: EditorView, event: ClipboardEvent): boolean {
    const { onImageDrop } = live.options
    const files = onImageDrop ? extractImageFilesFromPaste(event) : []
    if (!onImageDrop || files.length === 0) return false
    onImageDrop(files, view.state.selection.from)
    return true
}

/**
 * The rich text editor. One schema and one set of commands serve the text in HTML, the text in Markdown and the shared
 * document.
 */
export function useRichEditor(options: UseRichEditorOptions = {}): EditorResult {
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
        () => ({ generation, options: {}, state: null, isFocused: false, caret: null }),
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
                handleDrop: (view, event) => dropImages(live, view, event),
                handlePaste: (view, event) => pasteImages(live, view, event),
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

function handleOf(tiptapEditor: Editor, isCollab: boolean): EditorHandle {
    // An empty text for an editor that is gone would be saved over the text of a record
    const readable = () => {
        if (tiptapEditor.isDestroyed) throw new Error('the editor is gone')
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
        getMarkdown: async () => getEditorMarkdown(readable()),
        setContent: html => {
            writable('setContent')?.commands.setContent(html)
        },
        setMarkdown: markdown => {
            writable('setMarkdown')?.commands.setContent(markdown, { contentType: 'markdown' })
        },
        clear: () => {
            writable('clear')?.commands.clearContent()
        },
        focus: position => {
            if (!tiptapEditor.isDestroyed) focusAt(tiptapEditor, position)
        },
        getSelection: async () => {
            if (tiptapEditor.isDestroyed) return null
            const { from, to } = tiptapEditor.state.selection
            return { from, to }
        },
    }
}

function focusAt(editor: Editor, position: Parameters<EditorHandle['focus']>[0] = 'end') {
    const { view } = editor
    // The `focus` command of Tiptap comes a frame later, and it does nothing when the view is new on the page
    view.dom.focus({ preventScroll: true })
    if (typeof position === 'string') {
        editor.chain().focus(position).run()
        return
    }
    // A press beside the text has no position, and then the end is where the user expects the caret
    const pressed = view.posAtCoords({ left: position.x, top: position.y })
    if (pressed) editor.chain().focus().setTextSelection(pressed.pos).run()
    else editor.chain().focus('end').run()
}

function commandsOf(editor: Editor): EditorCommands {
    const chain = () => (editor.isDestroyed ? null : editor.chain().focus())
    return {
        toggleBold: () => chain()?.toggleBold().run(),
        toggleItalic: () => chain()?.toggleItalic().run(),
        toggleUnderline: () => chain()?.toggleUnderline().run(),
        toggleBulletList: () => chain()?.toggleBulletList().run(),
        toggleOrderedList: () => chain()?.toggleOrderedList().run(),
        toggleBlockquote: () => chain()?.toggleBlockquote().run(),
        toggleHeading: level =>
            chain()
                ?.toggleHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 })
                .run(),
        toggleCode: () => chain()?.toggleCode().run(),
        toggleCodeBlock: () => chain()?.toggleCodeBlock().run(),
        // With the caret in a link and no selection, the mark alone would leave the link as it is
        setLink: href => chain()?.extendMarkRange('link').setLink({ href }).run(),
        removeLink: () => chain()?.unsetLink().run(),
        insertImage: (src, alt) => chain()?.setImage({ src, alt }).run(),
        insertImageAt: (src, pos, alt) => {
            // The image was uploaded first, and the text can be shorter now
            const at = Math.min(Math.max(pos, 0), editor.state.doc.content.size)
            chain()?.insertContentAt(at, { type: 'image', attrs: { src, alt } }).run()
        },
        undo: () => chain()?.undo().run(),
        redo: () => chain()?.redo().run(),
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
const COLOR_VARIABLES = {
    '--editor-text-color': 'var(--color-foreground)',
    '--editor-placeholder-color': 'var(--color-field-placeholder)',
    '--editor-primary-color': 'var(--color-primary)',
    '--editor-accent-color': 'var(--color-primary)',
    // On the color of a person, as the initials of an avatar
    '--editor-caret-label-color': 'var(--color-avatar-foreground)',
}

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

    const style = {
        ...COLOR_VARIABLES,
        ...editorScaleVars(scale),
        ...(minHeight === undefined ? {} : { minHeight }),
    }
    return (
        <View className={`${EDITOR_SCOPE_CLASS} ${containerClassName ?? ''}`} style={style}>
            <EditorContent editor={editor} />
        </View>
    )
}
