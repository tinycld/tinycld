import {
    type EditorMessage,
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import { log } from '@tinycld/core/client/lib/logger'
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
    private readonly postMessage: YjsWebViewHostOptions['postMessage']
    private isAskingAgain = false

    constructor({ doc, postMessage }: YjsWebViewHostOptions) {
        this.doc = doc
        this.postMessage = postMessage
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
            this.isAskingAgain = false
        } catch {
            this.askAgain()
        }
        return true
    }

    /**
     * A change that the app cannot read is in the page only, so nobody else gets it and it is not saved. The page gets
     * the state of the document again, and answers with what the app does not have. Only one time until a change is read,
     * so a page that always fails gets no loop.
     */
    private askAgain(): void {
        // Without the error of Yjs: its message can have a part of the text
        log.error('core.editor.yjs', new Error('a change of the editor page cannot be read'))
        if (this.isAskingAgain) return
        this.isAskingAgain = true
        const vector = encodeUpdate(Y.encodeStateVector(this.doc))
        this.postMessage(makeMessage('yjs', YJS_UPDATE, { update: this.encodeState(), vector }))
    }

    /** The document changes in the page no more. A message of the page that is still on its way can come after it. */
    destroy(): void {
        this.doc.off('update', this.onDocUpdate)
    }
}
