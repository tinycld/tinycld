import {
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import {
    AWARENESS_CURSOR,
    AWARENESS_LEAVE,
    AWARENESS_PEERS,
    decodeUpdate,
    encodeUpdate,
    YJS_UPDATE,
} from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import { Awareness, applyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import * as z from 'zod/mini'
import type { RichEditorCollabOptions } from '../extensions'
import { decode, type PageContent } from './messages'

/** The origin of what came from the host. Without it, the page would send each update back. */
const FROM_HOST = Symbol('from-host')

const updateSchema = z.object({ update: z.string().check(z.minLength(1)) })
const leaveSchema = z.object({ clientIDs: z.array(z.number()) })

export type PageSharedDocument = ReturnType<typeof createPageSharedDocument>

/** The copy of the shared document in the page. The host has the connection, and takes each update from here. */
export function createPageSharedDocument(
    { field, state, peers, user }: Extract<PageContent, { is: 'shared' }>,
    post: (message: object) => void
) {
    // With a client id of its own: Yjs does not permit two documents with one id
    const document = new Y.Doc()
    Y.applyUpdate(document, decodeUpdate(state), FROM_HOST)
    const awareness = user ? new Awareness(document) : undefined
    if (awareness && peers) applyAwarenessUpdate(awareness, decodeUpdate(peers), FROM_HOST)

    document.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === FROM_HOST) return
        post(makeMessage('yjs', YJS_UPDATE, { update: encodeUpdate(update) }))
    })

    // The editor writes the caret at each transaction, also when it is where it was
    let lastSent: string | null = null
    awareness?.on('update', (_changes: unknown, origin: unknown) => {
        if (origin === FROM_HOST) return
        const cursor = awareness.getLocalState()?.cursor ?? null
        const written = JSON.stringify(cursor)
        if (written === lastSent) return
        lastSent = written
        post(makeMessage('awareness', AWARENESS_CURSOR, { cursor }))
    })

    const collab: RichEditorCollabOptions = { document, field, awareness, user }
    return {
        collab,
        receive({ namespace, type, payload }: RawEditorMessage) {
            if (namespace === 'yjs' && type === YJS_UPDATE) {
                const change = decode(updateSchema, payload)
                if (change) Y.applyUpdate(document, decodeUpdate(change.update), FROM_HOST)
                return
            }
            if (namespace !== 'awareness' || !awareness) return
            if (type === AWARENESS_PEERS) {
                const change = decode(updateSchema, payload)
                if (change) applyAwarenessUpdate(awareness, decodeUpdate(change.update), FROM_HOST)
            } else if (type === AWARENESS_LEAVE) {
                const gone = decode(leaveSchema, payload)
                if (gone) removeAwarenessStates(awareness, gone.clientIDs, FROM_HOST)
            }
        },
        destroy() {
            // Its timer runs until then
            awareness?.destroy()
            document.destroy()
        },
    }
}
