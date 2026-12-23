import {
    type EditorMessage,
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import * as Y from 'yjs'
import { decodeUpdate, encodeUpdate, YJS_UPDATE } from './webview/protocol'

/** The origin of a change that the user made in the page. The page has it already, so it does not go back there. */
export const RELAY_ORIGIN: unique symbol = Symbol('editor:yjs-relay')

export interface YjsWebViewHostOptions {
    /** The document of the room, which has the connection to the server. */
    doc: Y.Doc
    postMessage: (message: EditorMessage) => boolean
}

/**
 * Joins the shared document of the app and the copy of it in the page of a native editor. Only the app has a connection:
 * the page needs no credential, and the user is in the room one time.
 *
 * A change of the page comes into the document with `RELAY_ORIGIN`. The code that sends the changes to the server must not
 * leave that origin out, or nobody else gets what the user types.
 */
export class YjsWebViewHost {
    private readonly doc: Y.Doc
    private readonly onDocUpdate: (update: Uint8Array, origin: unknown) => void

    constructor({ doc, postMessage }: YjsWebViewHostOptions) {
        this.doc = doc
        this.onDocUpdate = (update, origin) => {
            if (origin === RELAY_ORIGIN) return
            postMessage(makeMessage('yjs', YJS_UPDATE, { update: encodeUpdate(update) }))
        }
        doc.on('update', this.onDocUpdate)
    }

    /** The document at this moment, with which the copy of the page begins. */
    encodeState(): string {
        return encodeUpdate(Y.encodeStateAsUpdate(this.doc))
    }

    /** Takes a message of the page. False when it is not one of `yjs`. */
    handleMessage({ namespace, type, payload }: RawEditorMessage): boolean {
        if (namespace !== 'yjs') return false
        if (type !== YJS_UPDATE) return true
        const update =
            typeof payload === 'object' && payload !== null && 'update' in payload
                ? payload.update
                : null
        if (typeof update !== 'string' || update === '') return true
        try {
            Y.applyUpdate(this.doc, decodeUpdate(update), RELAY_ORIGIN)
        } catch {
            // Not an update of Yjs. The document stays as it is.
        }
        return true
    }

    /** The document changes in the page no more. A message of the page that is still on its way can come after it. */
    destroy(): void {
        this.doc.off('update', this.onDocUpdate)
    }
}
