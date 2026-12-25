import type { NotAdded } from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import {
    type EditorMessage,
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import { AwarenessWebViewHost } from '@tinycld/core/client/lib/editor/rich/awareness-webview-host'
import type { TriggerItem } from '@tinycld/core/client/lib/editor/rich/triggers'
import type { FocusPosition } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
import { YjsWebViewHost } from '@tinycld/core/client/lib/editor/rich/yjs-webview-host'
import { log } from '@tinycld/core/client/lib/logger'
import { fileIdOf, fileSrc } from '@tinycld/core/shared/lib/editor/rich/authed-image'
import type * as z from 'zod/mini'
import type { RichEditorCollabOptions } from './extensions'
import { EditorGoneError, type RichEditorHandle } from './handle'
import type { EditorContentFormat } from './options'
import { isUnreadableJson } from './unreadable-json'
import {
    APP_CONFIGURE,
    APP_EDITOR_MOUNTED,
    APP_FILES_LEFT,
    APP_IMAGE_ADDRESS,
    APP_IMAGE_WANTED,
    APP_KEY,
    APP_LAST_TEXT,
    APP_LINK,
    APP_PAGE_ERROR,
    APP_TRIGGER_ITEMS,
    DOCUMENT_READ,
    DOCUMENT_REPLACE,
    DOCUMENT_RESULT,
    DOCUMENT_SELECTION,
    DOCUMENT_SET,
    decode,
    filesLeftSchema,
    imageWantedSchema,
    keySchema,
    type LastText,
    lastTextSchema,
    linkPressSchema,
    mountedSchema,
    type PageConfig,
    type PageContent,
    type PageInit,
    pageErrorSchema,
    type ReadRequest,
    readResultSchema,
    replaceResultSchema,
    selectionResultSchema,
} from './webview/messages'

/** The page answers in some milliseconds. After this time it hangs, and the caller must be able to tell the user. */
const ANSWER_LIMIT_MS = 3000
/**
 * The same while the page reads a text. A Markdown just below the limits of the editor (`markdown-fallback.ts`) takes up
 * to 6 s on a fast computer, and the page answers nothing in that time. A phone is about three times slower.
 */
const READING_LIMIT_MS = 20_000

/**
 * Before the page is loaded, the start of the web view is in the time too. On the emulator the first start took up to 2.1 s,
 * and a slow phone needs more. After this time the page does not come, and the user must hear of it.
 */
const START_LIMIT_MS = 10_000

/** In the place of the id of a request: the Markdown that the page builds its editor from. */
const START = 'start'

export type PageKey = z.infer<typeof keySchema>['key']

/** What the page must show. A new `generation` is a new editor; a change of `config` alone is not. */
export interface PageSurface {
    generation: number
    config: PageConfig
    /** The first text. A shared document has its own. */
    format: EditorContentFormat
    text: string
    collab?: RichEditorCollabOptions
    triggerItems: { triggerId: string; items: TriggerItem[] }[]
    autofocus: boolean
}

export interface RichPageHostOptions {
    post: (message: EditorMessage) => boolean
    focus: (position: FocusPosition) => void
    /** The signed address of a stored file. */
    fileUrl: (id: string) => Promise<string>
    onKey: (key: PageKey) => void
    /** The user pressed a link in a text that nobody edits. */
    onLink: (address: string) => void
    /** The user pasted or dropped files, and the page does not take them. */
    onFilesLeft: (left: NotAdded) => void
}

interface Waiting {
    generation: number
    resolve: (payload: unknown) => void
    reject: (error: Error) => void
    limit: ReturnType<typeof setTimeout>
}

interface Relay {
    yjs: YjsWebViewHost
    awareness: AwarenessWebViewHost | null
}

const gone = () => new EditorGoneError()

export type RichPageHost = ReturnType<typeof createRichPageHost>

/**
 * The side of the app for the page of the rich text editor (`webview/page.ts`). The page has the only copy of the text.
 * This side asks for it, and it keeps the last text that the page sent, for the case that the page stops.
 *
 * At a change of the surface, the messages of the old editor still come until the page says that the new one is there.
 */
export function createRichPageHost(options: RichPageHostOptions) {
    const { post, focus, fileUrl, onKey, onLink, onFilesLeft } = options
    let surface: PageSurface | null = null
    /** The generation that the page was told to build, and the one that it has. */
    let asked: number | null = null
    let mounted: number | null = null
    /** By generation. An old one stays until the page has a newer editor: its surface can still read it. */
    const lastTexts = new Map<number, LastText>()
    const textListeners = new Set<(generation: number) => void>()
    let sentConfig = ''
    /** For each trigger, the names that the page has: the list itself, and its text. A list can be long. */
    const sentItems = new Map<string, { items: TriggerItem[]; names: string }>()

    let requests = 0
    /**
     * The last Markdown that the page got: the first text of its editor (`START`), or one after that. Null when the page
     * says that it has read it.
     */
    let reading: { id: string; generation: number } | null = null
    const waiting = new Map<string, Waiting>()
    /** What a caller asked for before the editor was there. */
    let held: { generation: number; run: () => void; isText: boolean }[] = []
    let autofocused: number | null = null

    /** The shared document of each generation that the page was told to build, until the page has a newer one. */
    const relays = new Map<number, Relay | null>()
    const imagesWanted = new Set<string>()

    const listeners = new Set<() => void>()
    function setMounted(next: number | null) {
        if (mounted === next) return
        mounted = next
        for (const listener of [...listeners]) listener()
    }

    function endRelay(generation: number) {
        const relay = relays.get(generation)
        relays.delete(generation)
        relay?.yjs.destroy()
        relay?.awareness?.destroy()
    }

    /** The page has the editor of `generation`, so the ones before it send nothing any more. */
    function endRelaysBefore(generation: number) {
        for (const old of [...relays.keys()]) {
            if (old < generation) endRelay(old)
        }
    }

    /** The page has the editor, or it builds it before it reads the next message. */
    const isInPage = (generation: number) => asked === generation && relays.has(generation)

    function startRelay(
        generation: number,
        { document, awareness }: RichEditorCollabOptions
    ): Relay {
        // After the next init, this document must not go into the page any more: another one is there
        const send = (message: EditorMessage) => asked === generation && post(message)
        return {
            yjs: new YjsWebViewHost({ doc: document, postMessage: send }),
            awareness: awareness
                ? new AwarenessWebViewHost({ awareness, postMessage: send })
                : null,
        }
    }

    function contentFor({ generation, format, text, collab }: PageSurface): PageContent {
        // The page can stop before it gets the init, and then the same generation comes here again
        endRelay(generation)
        const relay = collab ? startRelay(generation, collab) : null
        relays.set(generation, relay)
        if (collab && relay) {
            const peers = relay.awareness?.encodePeers()
            const { field, user } = collab
            return {
                is: 'shared',
                field,
                state: relay.yjs.encodeState(),
                ...(peers ? { peers } : {}),
                ...(user ? { user } : {}),
            }
        }
        const last = lastTexts.get(generation)
        if (last) return { is: 'last', document: last.document, start: last.start }
        return { is: 'text', format, text }
    }

    /** True when the text of this editor has the file. The page cannot get the address of another one. */
    function isNamed(id: string): boolean {
        if (!surface || fileIdOf(fileSrc(id)) !== id) return false
        const { collab, text, generation } = surface
        const known = collab
            ? collab.document.getXmlFragment(collab.field).toString()
            : `${text}\n${lastTexts.get(generation)?.document ?? ''}`
        // The next character ends the id, or it is the id of another file
        return new RegExp(`${fileSrc(id)}(?![A-Za-z0-9_-])`).test(known)
    }

    async function sendAddress(id: string) {
        let address: string | null = null
        try {
            address = await fileUrl(id)
        } catch (error) {
            // The page shows the text of the image. The address is a key to the file, so it is never in the log.
            log.warn('core.editor.image', 'an image has no address', { id, error })
        }
        post(makeMessage('app', APP_IMAGE_ADDRESS, { id, address }))
    }

    function answerImages() {
        for (const id of [...imagesWanted]) {
            if (!isNamed(id)) continue
            imagesWanted.delete(id)
            void sendAddress(id)
        }
    }

    function sendConfig() {
        if (!surface || surface.generation !== mounted) return
        const { generation, config, triggerItems } = surface
        const written = JSON.stringify(config)
        if (
            written !== sentConfig &&
            post(makeMessage('app', APP_CONFIGURE, { generation, config }))
        ) {
            sentConfig = written
        }
        for (const { triggerId, items } of triggerItems) {
            const last = sentItems.get(triggerId)
            if (last?.items === items) continue
            const names = JSON.stringify(items)
            const isSame = last?.names === names
            if (isSame || post(makeMessage('app', APP_TRIGGER_ITEMS, { triggerId, items }))) {
                sentItems.set(triggerId, { items, names })
            }
        }
    }

    function runHeld() {
        const runs = held.filter(({ generation }) => generation === mounted)
        held = held.filter(({ generation }) => generation > (mounted ?? 0))
        for (const { run } of runs) run()
    }

    function noteMounted(generation: number) {
        // Not only the last one: until that is there, what the page sends is from this one
        if (!relays.has(generation)) return
        endRelaysBefore(generation)
        // The page drops a text for an old editor. One for this editor can still be behind its start
        const isStartRead = reading?.id === START && reading.generation === generation
        if (reading && (reading.generation < generation || isStartRead)) reading = null
        for (const old of [...lastTexts.keys()]) {
            if (old < generation) lastTexts.delete(old)
        }
        setMounted(generation)
        sendConfig()
        if (surface?.autofocus && surface.generation === generation && autofocused !== generation) {
            autofocused = generation
            focus('end')
        }
        runHeld()
    }

    /** `run` now, or when the editor of the generation is there. It never runs when that one is gone. */
    function whenMounted(generation: number, run: () => void, isText = false): boolean {
        if (mounted === generation && asked === generation) {
            run()
            return true
        }
        const isLater = asked === null || generation > asked
        if (!isLater && generation !== asked) return false
        held.push({ generation, run, isText })
        return true
    }

    /**
     * As `whenMounted`, for what reads or changes the text: these run in the order of the calls. They do not wait until the
     * page says that the editor is there, because another surface can take the editor before that.
     */
    function inTextOrder(generation: number, run: () => void): boolean {
        if (!isInPage(generation)) return whenMounted(generation, run, true)
        const isEarlier = (one: (typeof held)[number]) =>
            one.isText && one.generation === generation
        const earlier = held.filter(isEarlier)
        held = held.filter(one => !isEarlier(one))
        for (const one of earlier) one.run()
        run()
        return true
    }

    const limitOf = (end: (error: Error) => void, time: number) =>
        setTimeout(() => end(new Error('the editor did not answer')), time)

    /** The time for the answer of a page that is loaded, from now. */
    function limitAnswer(request: Waiting) {
        clearTimeout(request.limit)
        request.limit = limitOf(request.reject, reading ? READING_LIMIT_MS : ANSWER_LIMIT_MS)
    }

    /** The page is loaded and builds the editor, so the time for its start ends here. */
    function limitAnswers(generation: number) {
        for (const request of waiting.values()) {
            if (request.generation === generation) limitAnswer(request)
        }
    }

    function ask(generation: number, type: string, payload: object): Promise<unknown> {
        return new Promise((resolve, reject) => {
            const id = `${generation}-${++requests}`
            const end = (error: Error) => {
                clearTimeout(request.limit)
                waiting.delete(id)
                reject(error)
            }
            const limit = limitOf(end, START_LIMIT_MS)
            const request: Waiting = { generation, resolve, reject: end, limit }
            waiting.set(id, request)
            if (isInPage(generation)) limitAnswer(request)
            const send = () => {
                // It ended while the editor was built
                if (!waiting.has(id)) return
                // A Markdown that waited before it can be on its way to the page now
                limitAnswer(request)
                const message = makeMessage('document', type, { generation, ...payload }, id)
                if (!post(message)) end(gone())
            }
            if (!inTextOrder(generation, send)) end(gone())
        })
    }

    function noteAnswer({ requestId, payload }: RawEditorMessage) {
        if (requestId === reading?.id) reading = null
        const request = waiting.get(requestId ?? '')
        if (!request) return
        clearTimeout(request.limit)
        waiting.delete(requestId ?? '')
        request.resolve(payload)
    }

    function receiveApp({ type, payload }: RawEditorMessage) {
        if (type === APP_EDITOR_MOUNTED) {
            const message = decode(mountedSchema, payload)
            if (message) noteMounted(message.generation)
        } else if (type === APP_LAST_TEXT) {
            const message = decode(lastTextSchema, payload)
            if (!message || !relays.has(message.generation)) return
            lastTexts.set(message.generation, message)
            for (const listener of [...textListeners]) listener(message.generation)
            answerImages()
        } else if (type === APP_IMAGE_WANTED) {
            const message = decode(imageWantedSchema, payload)
            if (!message) return
            imagesWanted.add(message.id)
            answerImages()
        } else if (type === APP_KEY) {
            const message = decode(keySchema, payload)
            // A key of the surface before must do nothing in this one
            if (message && message.generation === surface?.generation) onKey(message.key)
        } else if (type === APP_PAGE_ERROR) {
            const message = decode(pageErrorSchema, payload)
            if (message) log.error('core.editor.page', new Error('the page has an error'), message)
        } else if (type === APP_LINK) {
            const message = decode(linkPressSchema, payload)
            if (message) onLink(message.address)
        } else if (type === APP_FILES_LEFT) {
            const message = decode(filesLeftSchema, payload)
            if (message) onFilesLeft(message)
        }
    }

    async function read(generation: number, request: Omit<ReadRequest, 'generation'>) {
        const result = decode(readResultSchema, await ask(generation, DOCUMENT_READ, request))
        if (!result) throw new Error('the editor gave no text')
        return result.texts
    }

    function partOf(texts: Promise<(string | null)[]>, at: number): Promise<string> {
        return texts.then(all => {
            const text = all[at]
            if (typeof text !== 'string') throw new Error('the editor cannot write this text')
            return text
        })
    }

    const readOne = (generation: number, part: ReadRequest['wanted'][number]) =>
        partOf(read(generation, { wanted: [part], isSave: false, isLast: false }), 0)

    /** The answer of the page, or `known` when the page is gone. */
    async function readOrLast(
        generation: number,
        request: Omit<ReadRequest, 'generation'>,
        known: (last: LastText) => (string | null)[]
    ) {
        try {
            if (isInPage(generation)) return await read(generation, request)
        } catch (error) {
            // A page that hangs still has the text, and the user can try again when the editor stays here
            if (isInPage(generation) && !request.isLast) throw error
        }
        const last = lastTexts.get(generation)
        if (!last) throw gone()
        return known(last)
    }

    const isUnreadable = (generation: number) =>
        isUnreadableJson(lastTexts.get(generation)?.document ?? '')

    /** The page is gone, and the next one must begin with an empty text. */
    function emptyLast(generation: number): boolean {
        if (isInPage(generation) || !lastTexts.has(generation)) return false
        const empty = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })
        const written = { html: '<p></p>', markdown: '' }
        const last = { document: empty, start: empty, written, writtenStart: written }
        lastTexts.set(generation, { generation, ...last })
        return true
    }

    return {
        /** The surface of each render. */
        update(next: PageSurface) {
            surface = next
            sendConfig()
        },
        /** For `initPayload`: the page builds its editor from it. */
        init(): PageInit {
            if (!surface) throw new Error('the editor has no surface')
            const { generation, config } = surface
            const content = contentFor(surface)
            asked = generation
            if (content.is === 'text' && content.format === 'markdown') {
                reading = { id: START, generation }
            }
            limitAnswers(generation)
            sentConfig = JSON.stringify(config)
            return { generation, config, content }
        },
        receive(message: RawEditorMessage) {
            // Until the new editor is there, these are from the old one
            const relay = mounted === null ? null : relays.get(mounted)
            if (relay?.awareness?.handleMessage(message)) return
            if (relay?.yjs.handleMessage(message)) {
                answerImages()
                return
            }
            if (message.namespace === 'app') receiveApp(message)
            else if (message.namespace === 'document' && message.type === DOCUMENT_RESULT) {
                noteAnswer(message)
            }
        },
        /** The page stopped. The next one starts with the last text. */
        lose() {
            endRelaysBefore(Number.POSITIVE_INFINITY)
            sentItems.clear()
            imagesWanted.clear()
            reading = null
            for (const request of [...waiting.values()]) request.reject(gone())
            setMounted(null)
        },
        /** The generation that the page has, or null. For `useSyncExternalStore`. */
        mounted: () => mounted,
        subscribe(listener: () => void) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        /** The handle of one generation. After that generation it reads nothing and it changes nothing. */
        handleOf(generation: number, isShared: boolean): RichEditorHandle {
            function set(format: EditorContentFormat, text: string) {
                if (isShared) {
                    log.debug('core.editor.rich', 'a shared document has its text from the server')
                    return
                }
                inTextOrder(generation, () => {
                    const id = `${generation}-${++requests}`
                    if (format === 'markdown') reading = { id, generation }
                    post(makeMessage('document', DOCUMENT_SET, { generation, format, text }, id))
                })
            }
            return {
                getHTML: () => readOne(generation, 'html'),
                getText: () => readOne(generation, 'text'),
                getMarkdown: () => readOne(generation, 'markdown'),
                setContent: html => set('html', html),
                setMarkdown: markdown => set('markdown', markdown),
                clear: () => set('html', ''),
                focus: position => {
                    whenMounted(generation, () => {
                        // The page would never say that it has the focus, and the wait for it has no other end
                        if (!isUnreadable(generation)) focus(position ?? 'end')
                    })
                },
                async getSelection() {
                    try {
                        const answer = await ask(generation, DOCUMENT_SELECTION, {})
                        return decode(selectionResultSchema, answer)
                    } catch {
                        return null
                    }
                },
                readStart(format) {
                    const wanted = [`start-${format}` as const]
                    const request = { wanted, isSave: false, isLast: false }
                    const known = ({ writtenStart }: LastText) => [writtenStart[format]]
                    return partOf(readOrLast(generation, request, known), 0)
                },
                readToSave(format, isLast) {
                    if (!isInPage(generation) && !lastTexts.has(generation)) return null
                    const request = { wanted: [format, 'html' as const], isSave: true, isLast }
                    const known = ({ written }: LastText) => [written[format], written.html]
                    const texts = readOrLast(generation, request, known)
                    return { text: partOf(texts, 0), html: partOf(texts, 1) }
                },
                async replaceStart(html, format, unreadable) {
                    const isEmptied = () => html === '' && emptyLast(generation)
                    if (isEmptied()) return { text: '', hasTyped: false }
                    let answer: unknown
                    try {
                        const text = { format, html, unreadable }
                        answer = await ask(generation, DOCUMENT_REPLACE, text)
                    } catch (error) {
                        if (isEmptied()) return { text: '', hasTyped: false }
                        throw error
                    }
                    const result = decode(replaceResultSchema, answer)
                    if (!result) throw new Error('the editor gave no text')
                    return result
                },
                readNow(format) {
                    const written = lastTexts.get(generation)?.written
                    if (!written || written.html === null) return null
                    return { html: written.html, text: written[format] }
                },
                isUnreadable: () => isUnreadable(generation),
                onChange(listener) {
                    const onText = (changed: number) => {
                        if (changed === generation) listener()
                    }
                    textListeners.add(onText)
                    return () => {
                        textListeners.delete(onText)
                    }
                },
            }
        },
    }
}
