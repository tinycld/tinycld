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
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Awareness, applyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import * as z from 'zod/mini'
import type { RichEditorCollabOptions } from '../extensions'
import { decode, type PageContent } from './messages'

/** The origin of what came from the host. Without it, the page would send each update back. */
const FROM_HOST = Symbol('from-host')

const updateSchema = z.object({ update: z.string().check(z.minLength(1)) })
const fromAppSchema = z.object({
    update: z.string().check(z.minLength(1)),
    vector: z.optional(z.string()),
})
const leaveSchema = z.object({ clientIDs: z.array(z.number()) })

export type PageSharedDocument = ReturnType<typeof createPageSharedDocument>

/**
 * The update with no state for `own`. Another person can send one for the id of the page, which each reader sees in the
 * edits, and `applyAwarenessUpdate` would take it as the state of the user of the page. It has no way to leave one out.
 */
function withoutClient(update: Uint8Array, own: number): Uint8Array {
    const decoder = decoding.createDecoder(update)
    const states = Array.from({ length: decoding.readVarUint(decoder) }, () => ({
        client: decoding.readVarUint(decoder),
        clock: decoding.readVarUint(decoder),
        state: decoding.readVarString(decoder),
    })).filter(({ client }) => client !== own)
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, states.length)
    for (const { client, clock, state } of states) {
        encoding.writeVarUint(encoder, client)
        encoding.writeVarUint(encoder, clock)
        encoding.writeVarString(encoder, state)
    }
    return encoding.toUint8Array(encoder)
}

/** The copy of the shared document in the page. The host has the connection, and takes each update from here. */
export function createPageSharedDocument(
    { field, state, peers, user }: Extract<PageContent, { is: 'shared' }>,
    post: (message: object) => void
) {
    // With a client id of its own: Yjs does not permit two documents with one id
    const document = new Y.Doc()
    Y.applyUpdate(document, decodeUpdate(state), FROM_HOST)
    const awareness = user ? new Awareness(document) : undefined
    const takePeers = (to: Awareness, update: string) =>
        applyAwarenessUpdate(to, withoutClient(decodeUpdate(update), to.clientID), FROM_HOST)
    if (awareness && peers) takePeers(awareness, peers)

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
        post(makeMessage('awareness', AWARENESS_CURSOR, { cursor, clientID: awareness.clientID }))
    })

    const collab: RichEditorCollabOptions = { document, field, awareness, user }
    return {
        collab,
        receive({ namespace, type, payload }: RawEditorMessage) {
            if (namespace === 'yjs' && type === YJS_UPDATE) {
                const change = decode(fromAppSchema, payload)
                if (!change) return
                Y.applyUpdate(document, decodeUpdate(change.update), FROM_HOST)
                if (change.vector === undefined) return
                const missing = Y.encodeStateAsUpdate(document, decodeUpdate(change.vector))
                post(makeMessage('yjs', YJS_UPDATE, { update: encodeUpdate(missing) }))
                return
            }
            if (namespace !== 'awareness' || !awareness) return
            if (type === AWARENESS_PEERS) {
                const change = decode(updateSchema, payload)
                if (change) takePeers(awareness, change.update)
            } else if (type === AWARENESS_LEAVE) {
                const gone = decode(leaveSchema, payload)
                if (!gone) return
                const others = gone.clientIDs.filter(id => id !== awareness.clientID)
                removeAwarenessStates(awareness, others, FROM_HOST)
            }
        },
        destroy() {
            // Its timer runs until then
            awareness?.destroy()
            document.destroy()
        },
    }
}
