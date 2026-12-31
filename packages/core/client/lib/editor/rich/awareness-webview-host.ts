import {
    type EditorMessage,
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import { type Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import {
    AWARENESS_CURSOR,
    AWARENESS_LEAVE,
    AWARENESS_PEERS,
    type AwarenessCursorPayload,
    encodeUpdate,
} from './webview/protocol'

export interface AwarenessWebViewHostOptions {
    /** The awareness of the room, which has the connection to the server. */
    awareness: Awareness
    postMessage: (message: EditorMessage) => boolean
}

interface Changes {
    added: number[]
    updated: number[]
    removed: number[]
}

/**
 * Carries the carets between the room and the page of a native editor.
 *
 * The page has an awareness of its own, because Yjs does not permit two documents with one client id. But the user must
 * be in the room one time. So the page sends only the place of its caret, and this puts it in the state of the app. The
 * page gets only the states of the other people: with the state of the user, it would draw a second caret for them.
 */
export class AwarenessWebViewHost {
    private readonly awareness: Awareness
    private readonly onAwarenessUpdate: (changes: Changes) => void
    private isDestroyed = false
    /** Known from the first caret of the page. The page leaves out its own id itself also before that. */
    private pageClientID: number | null = null

    constructor({ awareness, postMessage }: AwarenessWebViewHostOptions) {
        this.awareness = awareness
        this.onAwarenessUpdate = ({ added, updated, removed }) => {
            const present = [...added, ...updated].filter(id => this.isOther(id))
            if (present.length > 0) {
                const update = encodeUpdate(encodeAwarenessUpdate(awareness, present))
                postMessage(makeMessage('awareness', AWARENESS_PEERS, { update }))
            }
            const clientIDs = removed.filter(id => this.isForeign(id))
            if (clientIDs.length > 0) {
                postMessage(makeMessage('awareness', AWARENESS_LEAVE, { clientIDs }))
            }
        }
        awareness.on('update', this.onAwarenessUpdate)
    }

    /** The other people at this moment, with whom the page begins. Null when the user is alone. */
    encodePeers(): string | null {
        const others = [...this.awareness.getStates().keys()].filter(id => this.isOther(id))
        return others.length === 0
            ? null
            : encodeUpdate(encodeAwarenessUpdate(this.awareness, others))
    }

    /** Takes a message of the page. False when it is not one of `awareness`. */
    handleMessage({ namespace, type, payload }: RawEditorMessage): boolean {
        if (namespace !== 'awareness') return false
        if (this.isDestroyed || type !== AWARENESS_CURSOR) return true
        this.pageClientID = readClientID(payload) ?? this.pageClientID
        const cursor = readCursor(payload)
        // Only this field: the state also has the name of the user, and what a feature keeps there
        if (cursor !== undefined) this.awareness.setLocalStateField('cursor', cursor)
        return true
    }

    /** The editor of the page is gone, and the caret of the user with it. A page that stopped does not say that itself. */
    destroy(): void {
        this.isDestroyed = true
        this.awareness.off('update', this.onAwarenessUpdate)
        if (this.awareness.getLocalState()?.cursor) {
            this.awareness.setLocalStateField('cursor', null)
        }
    }

    /** `encodeAwarenessUpdate` throws for a person with no `meta`, who left already. */
    private isOther(clientID: number): boolean {
        return this.isForeign(clientID) && this.awareness.meta.has(clientID)
    }

    /** Neither the app nor its page. */
    private isForeign(clientID: number): boolean {
        return clientID !== this.awareness.clientID && clientID !== this.pageClientID
    }
}

function readClientID(payload: unknown): number | null {
    if (typeof payload !== 'object' || payload === null || !('clientID' in payload)) return null
    const { clientID } = payload
    return typeof clientID === 'number' ? clientID : null
}

/** Undefined for another shape, which would damage the state of the user. Null is right: the user left the editor. */
function readCursor(payload: unknown): AwarenessCursorPayload['cursor'] | undefined {
    if (typeof payload !== 'object' || payload === null || !('cursor' in payload)) return undefined
    const { cursor } = payload
    if (cursor === null) return null
    if (typeof cursor !== 'object' || !('anchor' in cursor) || !('head' in cursor)) return undefined
    const { anchor, head } = cursor
    return anchor === null || head === null ? undefined : { anchor, head }
}
