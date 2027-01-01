/**
 * The names and the payloads that each page of a native editor has. `message-bus/types.ts` has the envelope of a message.
 * The host and the page import this file, so it uses nothing of React Native and nothing of the DOM.
 */

/** Page to host, with no namespace: the page can take messages. It has no editor yet. */
export const EDITOR_READY = 'editor-ready'
/** Host to page: what the page needs to build its editor. */
export const APP_INIT = 'init'
/** Host to page: puts the caret in the editor. The payload is a `FocusPosition` of `host-commands.ts`. */
export const APP_FOCUS = 'focus'
/**
 * Host to page, after `focus`: a text that the user typed before the page had the focus. It goes to the place of the caret
 * at that focus, before what the user typed since.
 */
export const APP_TYPED = 'typed'
/** Host to page: `{ bottom }`, how much of the page the keyboard covers, in CSS pixels. */
export const APP_KEYBOARD_INSET = 'keyboard-inset'
/** Page to host, with no namespace: the state for the toolbar. It is the whole state each time. */
export const STATE_UPDATE = 'stateUpdate'
/** Host to page, in `format`: a boolean, if the user may type. */
export const FORMAT_SET_EDITABLE = 'set-editable'
/** Page to host, in `ui`: `{ height }` of the text in CSS pixels. A web view has no height of its own. */
export const UI_CONTENT_HEIGHT = 'content-height'
/**
 * Page to host, in `ui`: `{ top, bottom }` of the caret in CSS pixels from the top of the text, after each move of it. A
 * page that does not scroll itself sends it, and the view around the page scrolls to it.
 */
export const UI_CARET = 'caret'
/** Page to host, in `ui`: the page scrolled. */
export const UI_DOCUMENT_SCROLL = 'document-scroll'
/** Page to host, in `ui`: the page got the focus of the app by a tap on a text that the user cannot change. */
export const UI_FOCUS_TAKEN = 'focus-taken'

/**
 * In `yjs`, both ways: one update of the shared document. The host sends what comes from the room, and the page sends
 * what the user types. The page has no connection of its own: a second one would need a credential in the page, and the
 * user would be in the room two times.
 */
export const YJS_UPDATE = 'update'

export interface YjsUpdatePayload {
    /** An update of Yjs, from `encodeUpdate`. */
    update: string
    /**
     * In `yjs`, host to page: the state vector of the app, when it could not read a change of the page. The page answers
     * with all that the app does not have.
     */
    vector?: string
}

/**
 * In `awareness`, page to host: the caret of the user, or null when there is none.
 *
 * It is not a state of the awareness, because the client id of the page must not reach the room: the user would be there
 * two times. The host puts the caret into its own state. The positions name items of the document, so they are right in
 * each copy of it.
 */
export const AWARENESS_CURSOR = 'cursor'

export interface AwarenessCursorPayload {
    cursor: { anchor: unknown; head: unknown } | null
    /** The id of the page, so that the host can leave out a state that another person sends for it. */
    clientID: number
}

/**
 * In `awareness`, host to page: the states of the other people. The state of the user is not in it. It would come with
 * another client id than the one of the page, and the page would draw a second caret for the user.
 */
export const AWARENESS_PEERS = 'peers'

export interface AwarenessPeersPayload {
    /** From `encodeUpdate(encodeAwarenessUpdate(…))`. */
    update: string
}

/**
 * In `awareness`, host to page: the people who left. They have only their ids, because `encodeAwarenessUpdate` throws for
 * a person who is not there any more.
 */
export const AWARENESS_LEAVE = 'leave'

export interface AwarenessLeavePayload {
    clientIDs: number[]
}

// A message is text, and an update of Yjs has bytes. No `btoa`: the JavaScript engine of the app does not have to have it.
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function encodeUpdate(bytes: Uint8Array): string {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i] as number
        const b1 = bytes[i + 1]
        const b2 = bytes[i + 2]
        out += BASE64_ALPHABET[b0 >> 2]
        out += BASE64_ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)]
        out += b1 === undefined ? '=' : BASE64_ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)]
        out += b2 === undefined ? '=' : BASE64_ALPHABET[b2 & 0x3f]
    }
    return out
}

export function decodeUpdate(encoded: string): Uint8Array {
    const clean = encoded.replace(/=+$/, '')
    const bytes = new Uint8Array((clean.length * 3) >> 2)
    let acc = 0
    let bits = 0
    let out = 0
    for (const char of clean) {
        const value = BASE64_ALPHABET.indexOf(char)
        if (value < 0) continue
        acc = (acc << 6) | value
        bits += 6
        if (bits >= 8) {
            bits -= 8
            bytes[out++] = (acc >> bits) & 0xff
        }
    }
    return bytes
}
