import { notAddedOf } from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import {
    makeMessage,
    type RawEditorMessage,
    readEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import {
    applyKeyboardInset,
    focusEditor,
    readFocusPosition,
    readKeyboardInset,
    reapplyKeyboardInset,
} from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
import {
    APP_FOCUS,
    APP_INIT,
    APP_KEYBOARD_INSET,
    APP_TYPED,
    FORMAT_SET_EDITABLE,
    STATE_UPDATE,
    UI_CARET,
    UI_CONTENT_HEIGHT,
    UI_FOCUS_TAKEN,
} from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import { Editor, type JSONContent } from '@tiptap/core'
import { type Node, Slice } from '@tiptap/pm/model'
import { exitSuggestion } from '@tiptap/suggestion'
import * as z from 'zod/mini'
import {
    createDocumentSteps,
    type DocumentSteps,
    insertAtEnd,
    nodeFor,
    type StartMemory,
    typedSince,
} from '../document-steps'
import { commandsOf } from '../editor-commands'
import { EscapeKey } from '../escape-key'
import { buildRichEditorExtensions } from '../extensions'
import { isDragOfText, shareFiles, withoutLocalPictures } from '../extract-image-files'
import { NATIVE_MAX_WORK } from '../markdown-fallback'
import { mentionsAsText } from '../mention-node'
import { createEarlyKeys, type EarlyKeys } from './early-keys'
import { createKeptSelection, type KeptSelection } from './kept-selection'
import {
    APP_CONFIGURE,
    APP_EDITOR_MOUNTED,
    APP_FILES_LEFT,
    APP_IMAGE_ADDRESS,
    APP_IMAGE_WANTED,
    APP_KEY,
    APP_LAST_TEXT,
    APP_LINK,
    APP_TRIGGER_ITEMS,
    configureSchema,
    DOCUMENT_READ,
    DOCUMENT_REPLACE,
    DOCUMENT_RESULT,
    DOCUMENT_SELECTION,
    DOCUMENT_SET,
    decode,
    imageAddressSchema,
    initSchema,
    type LastText,
    type PageConfig,
    type PageInit,
    type ReadRequest,
    readSchema,
    replaceSchema,
    selectionSchema,
    setSchema,
    triggerItemsSchema,
    type WrittenText,
} from './messages'
import { createPageImages } from './page-images'
import { createPageSharedDocument, type PageSharedDocument } from './page-shared-document'
import { pageStateOf } from './page-state'
import { PAGE_STYLES } from './page-styles'
import { stopLostArrow } from './stop-arrows'
import { getTriggerItems, setTriggerItems } from './trigger-items-store'
import { createTriggerBridgeRender } from './trigger-render-bridge'

/** The time after a change until the host has the text, for the case that this page stops. */
const LAST_TEXT_AFTER_MS = 200

/** Below the last line. It covers the part of a pixel that the page and the host round in different ways. */
const SPACE_BELOW_PX = 24

export interface EditorPageOptions {
    root: HTMLElement
    post: (message: object) => void
    onError: (message: string, error: unknown) => void
}

interface Mounted {
    init: PageInit
    editor: Editor
    steps: DocumentSteps
    memory: StartMemory
    shared: PageSharedDocument | null
    kept: KeptSelection
    early: EarlyKeys
    /** The last read of this surface is done. What the user types after it is for the next surface. */
    isHandedOver: boolean
    /** The last text that the host got. The start is the same for the whole edit, so it is written one time. */
    posted: {
        now: Node
        start: Node | null
        startText: Pick<LastText, 'start' | 'writtenStart'>
    } | null
    /** Tells the host the state, also when it is the last one again. */
    answerState: () => void
    /** Tells the host the state when it changed. */
    showState: () => void
    stop: () => void
}

/** What an editor takes over from the one before it in the same page. */
interface Takeover {
    content?: JSONContent
    memory?: StartMemory
    caret?: { from: number; to: number }
}

/** A change of one of these needs another editor. The others change in the editor that is there. */
const builtFrom = ({ placeholder, characterLimit, triggers, hasSubmitShortcut }: PageConfig) =>
    JSON.stringify([placeholder, characterLimit, triggers, hasSubmitShortcut])

const parsedDocument = z.record(z.string(), z.unknown())
const readDocument = (json: string): JSONContent => decode(parsedDocument, JSON.parse(json)) ?? {}

/**
 * The page of the native editor. It has the only copy of the text, so what the host asks for happens here in one step:
 * no key press comes between.
 */
export function startEditorPage({ root, post: postNow, onError }: EditorPageOptions) {
    let mounted: Mounted | null = null
    let lastRequest = 0
    // The host takes all that comes before `editor-mounted` for the editor before, so the new one waits with its messages
    let held: object[] | null = null
    const post = (message: object) => {
        if (held) held.push(message)
        else postNow(message)
    }
    const listeners = new Set<(message: RawEditorMessage) => void>()
    const images = createPageImages((id, isRetry) => {
        // The host gives an address only for a file that it knows from the text
        if (mounted) postLastText(mounted)
        post(makeMessage('app', APP_IMAGE_WANTED, { id, isRetry }))
    })

    const sheet = document.createElement('style')
    sheet.textContent = PAGE_STYLES
    document.head.append(sheet)

    let isWindowLost = true
    const noteLoss = () => {
        isWindowLost = true
    }
    window.addEventListener('blur', noteLoss)

    // The web view asks the app before it follows a link, but on Android it follows it when no answer comes in 250 ms,
    // and the text would be gone. In a text that the user edits, a press on a link only moves the caret, as on the web.
    const stopLink = (event: Event) => {
        const link = event.target instanceof Element ? event.target.closest('a[href]') : null
        if (!link) return
        event.preventDefault()
        const address = link.getAttribute('href')
        if (mounted?.editor.isEditable === false) post(makeMessage('app', APP_LINK, { address }))
    }
    root.addEventListener('click', stopLink)

    // A tap gives `touchstart`, `focus` and `click`. A scroll or a long press that selects a word gives no `click`: the
    // focus stays in the page then, because its loss would close the menu with Copy. A tap on a link goes elsewhere.
    let hasNewFocus = false
    const noteTouch = () => {
        hasNewFocus = false
    }
    const noteFocus = () => {
        hasNewFocus = true
    }
    const noteTap = (event: Event) => {
        const isLocked = mounted?.editor.isEditable === false
        if (hasNewFocus && isLocked && !event.defaultPrevented)
            post(makeMessage('ui', UI_FOCUS_TAKEN, null))
        hasNewFocus = false
    }
    window.addEventListener('touchstart', noteTouch, { passive: true })
    window.addEventListener('focus', noteFocus)
    window.addEventListener('click', noteTap)

    // On the window, so the editor and its lists come first
    const stopArrow = (event: KeyboardEvent) => {
        if (mounted) stopLostArrow(mounted.editor, event)
    }
    window.addEventListener('keydown', stopArrow)

    let applied: PageConfig['variables'] = {}
    function applyVariables({ variables }: PageConfig) {
        const { style } = document.documentElement
        // A surface with no type scale must not have the one of the surface before
        for (const name of Object.keys(applied)) {
            if (!(name in variables)) style.removeProperty(name)
        }
        for (const [name, value] of Object.entries(variables)) style.setProperty(name, value)
        applied = variables
    }

    const attributesOf = ({ label }: PageConfig): Record<string, string> => ({
        role: 'textbox',
        'aria-multiline': 'true',
        ...(label ? { 'aria-label': label } : {}),
    })

    function postLastText(of: Mounted) {
        const { init, editor, steps, memory, posted } = of
        // The host has a shared document itself
        if (init.content.is === 'shared') return
        const written = (node: Node): WrittenText => ({
            html: steps.writeOrNull('html', node),
            markdown: steps.writeOrNull('markdown', node),
        })
        const now = editor.state.doc
        const isSameStart = posted !== null && posted.start === memory.start
        // Each image of a set asks for its address, and the host needs the text one time
        if (isSameStart && posted.now === now) return
        const startNow = () => {
            const node = steps.start()
            return { start: JSON.stringify(node.toJSON()), writtenStart: written(node) }
        }
        const startText = isSameStart ? posted.startText : startNow()
        const message: LastText = {
            generation: init.generation,
            document: JSON.stringify(now.toJSON()),
            written: written(now),
            ...startText,
        }
        of.posted = { now, start: memory.start, startText }
        post(makeMessage('app', APP_LAST_TEXT, message))
    }

    /** The page takes no files, and only the host can tell the user. True when there is nothing for the text. */
    function leaveFiles(data: DataTransfer | null, slice: Slice): boolean {
        const share = data && shareFiles(data, slice, false)
        if (!share) return false
        const left = notAddedOf(share.rest)
        const hasNews = left.count > 0 || left.hasFolder || left.hasLostPictures
        if (hasNews) post(makeMessage('app', APP_FILES_LEFT, left))
        return !share.keepsContent
    }

    function extensionsFor(init: PageInit, shared: PageSharedDocument | null) {
        const { generation, config } = init
        const postKey = (key: 'submit' | 'link' | 'escape') =>
            post(makeMessage('app', APP_KEY, { generation, key }))
        const bridge = {
            post,
            listen: (listener: (message: RawEditorMessage) => void) => {
                listeners.add(listener)
                return () => {
                    listeners.delete(listener)
                }
            },
            newRequestId: (id: string) => `${id}-${generation}-${++lastRequest}`,
            exitSuggestion,
            editorInstanceId: config.editorInstanceId,
        }
        return [
            ...buildRichEditorExtensions({
                placeholder: config.placeholder,
                characterLimit: config.characterLimit,
                imageNodeView: images.nodeView,
                onSubmitShortcut: config.hasSubmitShortcut ? () => postKey('submit') : undefined,
                onLinkShortcut: () => {
                    if (!mounted?.init.config.hasLinkShortcut) return false
                    postKey('link')
                    return true
                },
                triggers: config.triggers.map(trigger => ({
                    ...trigger,
                    get allItems() {
                        return getTriggerItems(trigger.id)
                    },
                    // Only the list of the web uses it
                    onStateChange: () => {},
                    render: createTriggerBridgeRender(trigger, bridge),
                })),
                collab: shared?.collab,
                onMarkdownError: (error, { problem }) => onError(`Markdown: ${problem}`, error),
                maxMarkdownWork: NATIVE_MAX_WORK,
            }),
            EscapeKey.configure({
                onEscape: () => {
                    postKey('escape')
                    return true
                },
            }),
        ]
    }

    function contentOf({ content }: PageInit, takeover: Takeover) {
        if (content.is === 'shared') return {}
        if (takeover.content) return { content: mentionsAsText(takeover.content) }
        if (content.is === 'last')
            return { content: mentionsAsText(readDocument(content.document)) }
        const contentType = content.format === 'markdown' ? ('markdown' as const) : undefined
        return { content: content.text, contentType }
    }

    function mount(init: PageInit, takeover: Takeover): Mounted {
        const { config, content } = init
        applyVariables(config)
        const shared = content.is === 'shared' ? createPageSharedDocument(content, post) : null
        const element = document.createElement('div')
        root.replaceChildren(element)
        const editor = new Editor({
            element,
            extensions: extensionsFor(init, shared),
            ...contentOf(init, takeover),
            editable: config.editable,
            editorProps: {
                attributes: attributesOf(config),
                handlePaste: (_, event, slice) => leaveFiles(event.clipboardData, slice),
                handleDrop: (view, { dataTransfer }, slice) =>
                    !isDragOfText(view, dataTransfer) && leaveFiles(dataTransfer, slice),
                transformPastedHTML: withoutLocalPictures,
            },
        })
        const memory = takeover.memory ?? { start: null }
        const steps = createDocumentSteps(editor, memory)
        if (!takeover.memory) {
            memory.start =
                content.is === 'last'
                    ? nodeFor(editor.schema, readDocument(content.start))
                    : editor.state.doc
        }
        if (takeover.caret) editor.commands.setTextSelection(within(editor, takeover.caret))
        const next: Mounted = {
            init,
            editor,
            steps,
            memory,
            shared,
            kept: createKeptSelection(editor, () => next.showState()),
            early: createEarlyKeys(editor),
            isHandedOver: false,
            posted: null,
            answerState: () => {},
            showState: () => {},
            stop: () => {},
        }
        Object.assign(next, watch(next))
        reapplyKeyboardInset(editor)
        return next
    }

    /** Tells the host about the state, the height and the text. */
    function watch(of: Mounted): Pick<Mounted, 'answerState' | 'showState' | 'stop'> {
        const { editor, init } = of
        const { generation } = init
        let lastState = ''
        let lastHeight = 0
        let stateTimer: ReturnType<typeof setTimeout> | undefined
        let textTimer: ReturnType<typeof setTimeout> | undefined
        let caretTimer: ReturnType<typeof setTimeout> | undefined

        const postState = () => {
            stateTimer = undefined
            const payload = pageStateOf(editor, generation, of.kept.selection())
            const written = JSON.stringify(payload)
            if (written === lastState) return
            lastState = written
            post({ type: STATE_UPDATE, payload })
        }
        // One message for many changes. No animation frame: a web view outside the screen gets none.
        const scheduleState = () => {
            stateTimer ??= setTimeout(postState, 0)
        }
        const flushText = () => {
            if (textTimer === undefined) return
            clearTimeout(textTimer)
            textTimer = undefined
            postLastText(of)
        }
        const scheduleText = () => {
            textTimer ??= setTimeout(flushText, LAST_TEXT_AFTER_MS)
        }
        const postHeight = () => {
            // Not the height of the editor: that is at least the height of the web view, and it could only grow
            const last = editor.view.dom.lastElementChild
            if (!last) return
            const bottom = last.getBoundingClientRect().bottom + window.scrollY
            const margin = Number.parseFloat(getComputedStyle(last).marginBottom) || 0
            const height = Math.ceil(bottom + margin + SPACE_BELOW_PX)
            if (Math.abs(height - lastHeight) < 2) return
            lastHeight = height
            post(makeMessage('ui', UI_CONTENT_HEIGHT, { height }))
        }

        const postCaret = () => {
            caretTimer = undefined
            if (!editor.isFocused) return
            const place = editor.view.coordsAtPos(editor.state.selection.head)
            const top = Math.round(place.top + window.scrollY)
            const bottom = Math.round(place.bottom + window.scrollY)
            post(makeMessage('ui', UI_CARET, { top, bottom }))
        }
        // After the height, so that the view around the page has the room to scroll
        const scheduleCaret = () => {
            caretTimer ??= setTimeout(postCaret, 0)
        }

        editor.on('transaction', ({ transaction }) => {
            scheduleState()
            if (transaction.docChanged) scheduleText()
            postHeight()
            if (transaction.docChanged || transaction.selectionSet) scheduleCaret()
        })
        // The focus gives no transaction
        editor.on('focus', () => {
            scheduleState()
            scheduleCaret()
        })
        editor.on('blur', () => {
            scheduleState()
            flushText()
        })
        // An image that loads, or another width of the web view, changes the height with no transaction
        const observer = new ResizeObserver(postHeight)
        observer.observe(document.body)
        observer.observe(editor.view.dom)
        postHeight()
        scheduleState()

        return {
            answerState: () => {
                lastState = ''
                scheduleState()
            },
            showState: scheduleState,
            stop: () => {
                observer.disconnect()
                clearTimeout(stateTimer)
                clearTimeout(textTimer)
                clearTimeout(caretTimer)
            },
        }
    }

    function unmount({ editor, shared, kept, stop }: Mounted) {
        stop()
        kept.stop()
        editor.destroy()
        shared?.destroy()
    }

    const within = ({ state }: Editor, { from, to }: { from: number; to: number }) => ({
        from: Math.min(from, state.doc.content.size),
        to: Math.min(to, state.doc.content.size),
    })

    function init(next: PageInit) {
        const last = mounted
        if (last && next.generation <= last.init.generation) return
        const isShared = next.content.is === 'shared'
        const isTaken = last?.isHandedOver && next.config.editable
        const typed = isTaken ? typedSince(last.steps.start(), last.editor.state.doc) : null
        const hadFocus = last?.editor.isFocused ?? false
        if (last) unmount(last)
        mounted = null
        const waiting: object[] = []
        held = waiting
        try {
            const now = mount(next, {})
            mounted = now
            const { editor } = now
            if (typed && !isShared) {
                const content = mentionsAsText({ content: typed.content.toJSON() ?? [] }).content
                const { openStart, openEnd } = typed
                insertAtEnd(editor, Slice.fromJSON(editor.schema, { content, openStart, openEnd }))
            }
            // The next key press must have a place before the host sends the caret
            if (hadFocus && next.config.editable) focusEditor(editor, 'end')
            postNow(makeMessage('app', APP_EDITOR_MOUNTED, { generation: next.generation }))
        } finally {
            held = null
            // Without an editor the host still sees the old one, and these are not from that
            if (mounted) {
                // Before the questions for images: the id of an image is plain only in this form of the text, and Markdown
                // can escape it. It also tells the host what "no change" is, and what the user typed before this.
                postLastText(mounted)
                for (const message of waiting) postNow(message)
            }
        }
    }

    function configure(config: PageConfig) {
        const last = mounted
        if (!last) return
        const next: PageInit = { ...last.init, config }
        const isSame = builtFrom(config) === builtFrom(last.init.config)
        // The host has a shared document, but this page has its own copy, and another editor needs a new one
        if (isSame || last.shared) {
            last.init = next
            applyVariables(config)
            last.editor.setEditable(config.editable, false)
            last.editor.setOptions({
                editorProps: {
                    ...last.editor.options.editorProps,
                    attributes: attributesOf(config),
                },
            })
            return
        }
        const { from, to } = last.editor.state.selection
        const hadFocus = last.editor.isFocused
        const content = last.editor.getJSON()
        const kept = last.kept.snapshot()
        unmount(last)
        mounted = mount(next, { content, memory: last.memory, caret: { from, to } })
        // The timer of the old editor had the last changes
        postLastText(mounted)
        if (hadFocus) focusEditor(mounted.editor, 'keep')
        // Last: a caret that the lines above set would end it
        if (kept) mounted.kept.restore(kept)
    }

    function read(of: Mounted, { wanted, isSave, isLast }: ReadRequest) {
        const { editor, steps } = of
        const writers = {
            html: () => editor.getHTML(),
            text: () => editor.getText(),
            markdown: () => steps.write('markdown', editor.state.doc),
            'start-html': () => steps.write('html', steps.start()),
            'start-markdown': () => steps.write('markdown', steps.start()),
        }
        const texts = wanted.map(part => {
            try {
                return writers[part]()
            } catch (error) {
                // The other parts are still right, and the host tells the user
                onError(`the page cannot write ${part}`, error)
                return null
            }
        })
        if (isSave) steps.markStart()
        if (isLast) of.isHandedOver = true
        return { texts }
    }

    function receiveDocument(of: Mounted, { type, payload, requestId }: RawEditorMessage) {
        const { editor, steps, shared, init: own } = of
        const isOwn = <T extends { generation: number }>(request: T | null): request is T =>
            request?.generation === own.generation
        const answer = (result: object) =>
            post(makeMessage('document', DOCUMENT_RESULT, result, requestId))

        if (type === DOCUMENT_READ) {
            const request = decode(readSchema, payload)
            if (isOwn(request)) answer(read(of, request))
        } else if (type === DOCUMENT_SELECTION) {
            const { from, to } = of.kept.selection()
            if (isOwn(decode(selectionSchema, payload))) answer({ from, to })
        } else if (type === DOCUMENT_SET) {
            const request = decode(setSchema, payload)
            // The text of a shared document comes from the server
            if (!isOwn(request) || shared) return
            const contentType = request.format === 'markdown' ? ('markdown' as const) : undefined
            editor.commands.setContent(request.text, { contentType })
            of.kept.drop()
            steps.markStart()
            postLastText(of)
            // The host then knows that the page is free again. The last text does not say after which set it came
            if (requestId) answer({})
        } else if (type === DOCUMENT_REPLACE) {
            const request = decode(replaceSchema, payload)
            if (!isOwn(request)) return
            if (shared) {
                answer({ text: null, hasTyped: false })
                return
            }
            const { html, format, unreadable } = request
            const replaced = steps.replaceStart(html, format, unreadable)
            of.kept.drop()
            // At once: when this page stops, a message that was sent must not come back into its box. Before the answer:
            // the host reads the last text after it, and must not get the one before the replace.
            postLastText(of)
            answer(replaced)
        }
    }

    function receiveFormat({ editor, kept }: Mounted, { type, payload }: RawEditorMessage) {
        if (type === FORMAT_SET_EDITABLE) {
            if (typeof payload === 'boolean') editor.setEditable(payload, false)
            return
        }
        // The commands of the editor change a locked text too, and a menu can stay open while the edit becomes read-only
        if (!editor.isEditable) return
        kept.putBack()
        runFormat(editor, type, payload)
    }

    function receiveApp({ type, payload }: RawEditorMessage) {
        if (type === APP_INIT) {
            const next = decode(initSchema, payload)
            if (next) init(next)
        } else if (type === APP_CONFIGURE) {
            const request = decode(configureSchema, payload)
            if (request?.generation === mounted?.init.generation && request) {
                configure(request.config)
            }
        } else if (type === APP_TRIGGER_ITEMS) {
            const request = decode(triggerItemsSchema, payload)
            if (!request) return
            setTriggerItems(request.triggerId, request.items)
            // The HTML of a mention has the name in it
            if (mounted) mounted.posted = null
        } else if (type === APP_IMAGE_ADDRESS) {
            const request = decode(imageAddressSchema, payload)
            if (request) images.setAddress(request.id, request.address)
        } else if (type === APP_FOCUS && mounted) {
            // After a move of the web view, the editor still says that it has the focus, and `focus` does nothing. At
            // another time a blur would stop the word that the keyboard of Android writes.
            if (isWindowLost) mounted.editor.view.dom.blur()
            isWindowLost = false
            if (readFocusPosition(payload) !== 'keep') mounted.kept.drop()
            focusEditor(mounted.editor, payload)
            // The host waits for this. A blur and a focus in one step change nothing in the state.
            mounted.answerState()
            mounted.early.mark()
        } else if (type === APP_TYPED && mounted) {
            if (typeof payload === 'string') mounted.early.insert(payload)
        } else if (type === APP_KEYBOARD_INSET && mounted) {
            const bottom = readKeyboardInset(payload)
            if (bottom !== null) applyKeyboardInset(mounted.editor, bottom)
        }
    }

    function dispatch(message: RawEditorMessage) {
        for (const listener of [...listeners]) listener(message)
        if (message.namespace === 'app') receiveApp(message)
        else if (!mounted) return
        else if (message.namespace === 'document') receiveDocument(mounted, message)
        else if (message.namespace === 'format') receiveFormat(mounted, message)
        else mounted.shared?.receive(message)
    }

    return {
        /** One message of the host, as it came over the bridge. */
        receive(data: unknown) {
            const message = readEditorMessage(data)
            if (!message) return
            try {
                dispatch(message)
            } catch (error) {
                onError(`${message.namespace}/${message.type}`, error)
            }
        },
        destroy() {
            if (mounted) unmount(mounted)
            mounted = null
            window.removeEventListener('blur', noteLoss)
            window.removeEventListener('keydown', stopArrow)
            root.removeEventListener('click', stopLink)
            window.removeEventListener('touchstart', noteTouch)
            window.removeEventListener('focus', noteFocus)
            window.removeEventListener('click', noteTap)
            sheet.remove()
        },
    }
}

const linkSchema = z.string()
const imageSchema = z.object({ src: z.string().check(z.minLength(1)), alt: z.optional(z.string()) })
const levelSchema = z.number().check(z.gte(1), z.lte(6))

/** One command of the toolbar, with the names of `webview-editor-commands.ts`. */
function runFormat(editor: Editor, type: string, payload: unknown) {
    const commands = commandsOf(editor)
    const plain: Record<string, (() => void) | undefined> = {
        'toggle-bold': commands.toggleBold,
        'toggle-italic': commands.toggleItalic,
        'toggle-underline': commands.toggleUnderline,
        'toggle-bulletList': commands.toggleBulletList,
        'toggle-orderedList': commands.toggleOrderedList,
        'toggle-blockquote': commands.toggleBlockquote,
        'toggle-code': commands.toggleCode,
        'toggle-code-block': commands.toggleCodeBlock,
        undo: commands.undo,
        redo: commands.redo,
    }
    if (type === 'toggle-heading') {
        const level = decode(levelSchema, payload)
        if (level !== null) commands.toggleHeading(level)
    } else if (type === 'set-link') {
        const href = decode(linkSchema, payload)
        if (href) commands.setLink(href)
        else if (href === '') commands.removeLink()
    } else if (type === 'insert-image') {
        const image = decode(imageSchema, payload)
        if (image) commands.insertImage?.(image.src, image.alt)
    } else plain[type]?.()
}
