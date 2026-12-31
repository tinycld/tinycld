import type { FerrobaseError } from '@ferrobase/client'
import type { ProviderStatus, ReadOnlyReason } from '@ferrobase/client/yjs'
import type { SaveFileInput } from '@tinycld/core/client/lib/save-file'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'

/** Who a client says it is, in its presence and at its caret. */
export interface RoomUser {
    id: string
    name: string
    color: string
}

/** A file with the content of a document, for `saveFile`. */
export type DocumentCopy = SaveFileInput

export interface DocumentRoomOptions {
    /**
     * Gives the file of the document, for "Save a copy" when the server does not take the changes. The room keeps it, so
     * it works also after the page went away: take all that it needs from `doc`. For the rich text editor of core:
     * `richTextCopy` of `lib/editor/rich/rich-text-copy`.
     */
    getCopy?: (doc: Y.Doc) => DocumentCopy | Promise<DocumentCopy>
    /** The name of the document, for the notice after the person left the page. */
    title?: string
}

/**
 * Why the server does not take the changes. `refused`: it will never take them. `too_large`: they are too large to
 * send. `read_only`: the user cannot change the document now, and the changes go out when they can again. `closed`: the
 * document was deleted, or the user cannot open it any more. `ended`: the server or the connection closed it for
 * another reason.
 */
export type LostWorkProblem = 'refused' | 'too_large' | 'read_only' | 'closed' | 'ended'

/** Changes of one document that the server does not have and does not take now. */
export interface LostWorkRecord {
    id: number
    documentId: string
    title: string | undefined
    problem: LostWorkProblem
    /** A copy was saved since the last change. */
    isCopied: boolean
    /** Null when the room got no `getCopy`. */
    getCopy: (() => Promise<DocumentCopy>) | null
    /**
     * Call it only when the app knows that the file is saved, which a device does not know after its share sheet. It
     * counts for the last `getCopy`, and does nothing when an edit came since. The notice of the shell does not come for
     * a copy that the page saved.
     */
    noteCopied: (from: 'page' | 'shell') => void
    /**
     * Ends the notice of the shell. For `closed` and `ended`, and with no part of the app on the document also for `refused` and
     * `too_large`, the changes go.
     */
    dismiss: () => void
}

export interface LostWork extends LostWorkRecord {
    /** False for the changes of an earlier room of the document, which ended. */
    isOfThisRoom: boolean
}

/** The live room of one document, as `useDocumentRoom` gives it. */
export interface DocumentRoom {
    /** The shared document. Null with no document id, and until the room is open. */
    doc: Y.Doc | null
    /** Null when `doc` is null. */
    awareness: Awareness | null
    /** `closed`: the server or the connection ended the room. A new mount opens a new one. */
    status: ProviderStatus
    /** Why the status is `readOnly`, when the server says more. */
    reason: ReadOnlyReason
    /** Why the room did not open, or why it ended. A screen tests its `code`. */
    error: FerrobaseError | null
    canEdit: boolean
    /**
     * An edit has waited a second or more with no `ack` of the server, or waits while the status is not `synced`. Normal
     * typing never sets it. Such an edit is only in the memory of the app.
     */
    isUnsaved: boolean
    /** True while the server does not have all edits, exact at the call: for a leave guard. It renders nothing. */
    hasPendingEdits: () => boolean
    /** The signed-in user, for `collab` of the editor. Undefined until the name is known. */
    user: RoomUser | undefined
    /** Null while the server takes each change. `DocumentLostWork` shows it. */
    lostWork: LostWork | null
    /**
     * Drops the changes of a `refused` or `too_large` room, and opens the document again with a new `doc` and
     * `awareness`. Each part of the app that has the room gets them. It does nothing else.
     */
    openAgain: () => void
}
