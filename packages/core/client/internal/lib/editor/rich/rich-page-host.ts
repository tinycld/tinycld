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
import type { RichEditorHandle } from './handle'
import type { EditorContentFormat } from './options'
import {
    APP_CONFIGURE,
    APP_EDITOR_MOUNTED,
    APP_IMAGE_ADDRESS,
    APP_IMAGE_WANTED,
    APP_KEY,
    APP_LAST_TEXT,
    APP_PAGE_ERROR,
    APP_TRIGGER_ITEMS,
    DOCUMENT_READ,
    DOCUMENT_REPLACE,
    DOCUMENT_RESULT,
    DOCUMENT_SELECTION,
    DOCUMENT_SET,
    decode,
    imageWantedSchema,
    keySchema,
    type LastText,
    lastTextSchema,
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

const gone = () => new Error('the editor is gone')

export type RichPageHost = ReturnType<typeof createRichPageHost>

/**
 * The side of the app for the page of the rich text editor (`webview/page.ts`). The page has the only copy of the text.
 * This side asks for it, and it keeps the last text that the page sent, for the case that the page stops.
 *
 * At a change of the surface, the messages of the old editor still come until the page says that the new one is there.
 */
export function createRichPageHost({ post, focus, fileUrl, onKey }: RichPageHostOptions) {
    let surface: PageSurface | null = null
    /** The generation that the page was told to build, and the one that it has. */
    let asked: number | null = null
    let mounted: number | null = null
    let lastText: LastText | null = null
    let sentConfig = ''
    /** For each trigger, the names that the page has: the list itself, and its text. A list can be long. */
    const sentItems = new Map<string, { items: TriggerItem[]; names: string }>()

    let requests = 0
    const waiting = new Map<string, Waiting>()
    /** What a caller asked for before the editor was there. */
    let held: { generation: number; run: () => void }[] = []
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

    /** The page has the editor of `generation`, so the ones before it send nothing any more. */
    function endRelaysBefore(generation: number) {
        for (const [old, relay] of [...relays]) {
            if (old >= generation) continue
            relays.delete(old)
            relay?.yjs.destroy()
            relay?.awareness?.destroy()
        }
    }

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
        if (lastText?.generation === generation) {
            return { is: 'last', document: lastText.document, start: lastText.start }
        }
        lastText = null
        return { is: 'text', format, text }
    }

    /** True when the text of this editor has the file. The page cannot get the address of another one. */
    function isNamed(id: string): boolean {
        if (!surface || fileIdOf(fileSrc(id)) !== id) return false
        const { collab, text } = surface
        const known = collab
            ? collab.document.getXmlFragment(collab.field).toString()
            : `${text}\n${lastText?.document ?? ''}`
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
        setMounted(generation)
        sendConfig()
        if (surface?.autofocus && surface.generation === generation && autofocused !== generation) {
            autofocused = generation
            focus('end')
        }
        runHeld()
    }

    /** `run` now, or when the editor of the generation is there. It never runs when that one is gone. */
    function whenMounted(generation: number, run: () => void): boolean {
        if (mounted === generation && asked === generation) {
            run()
            return true
        }
        const isLater = asked === null || generation > asked
        if (!isLater && generation !== asked) return false
        held.push({ generation, run })
        return true
    }

    function ask(generation: number, type: string, payload: object): Promise<unknown> {
        return new Promise((resolve, reject) => {
            const id = `${generation}-${++requests}`
            const end = (error: Error) => {
                clearTimeout(limit)
                waiting.delete(id)
                reject(error)
            }
            const limit = setTimeout(
                () => end(new Error('the editor did not answer')),
                ANSWER_LIMIT_MS
            )
            waiting.set(id, { generation, resolve, reject: end, limit })
            const send = () => {
                // It ended while the editor was built
                if (!waiting.has(id)) return
                const message = makeMessage('document', type, { generation, ...payload }, id)
                if (!post(message)) end(gone())
            }
            if (!whenMounted(generation, send)) end(gone())
        })
    }

    function noteAnswer({ requestId, payload }: RawEditorMessage) {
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
            if (message?.generation !== asked || !message) return
            lastText = message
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
            if (message) log.error('core.editor.page', new Error(message.message), message)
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
                whenMounted(generation, () => {
                    post(makeMessage('document', DOCUMENT_SET, { generation, format, text }))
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
                    whenMounted(generation, () => focus(position ?? 'end'))
                },
                async getSelection() {
                    try {
                        const answer = await ask(generation, DOCUMENT_SELECTION, {})
                        return decode(selectionResultSchema, answer)
                    } catch {
                        return null
                    }
                },
                readStart: format => readOne(generation, `start-${format}`),
                readToSave(format, isLast) {
                    const texts = read(generation, {
                        wanted: [format, 'html'],
                        isSave: true,
                        isLast,
                    })
                    return { text: partOf(texts, 0), html: partOf(texts, 1) }
                },
                async replaceStart(html, format) {
                    const answer = await ask(generation, DOCUMENT_REPLACE, { format, html })
                    const result = decode(replaceResultSchema, answer)
                    if (!result) throw new Error('the editor gave no text')
                    return result
                },
            }
        },
    }
}
