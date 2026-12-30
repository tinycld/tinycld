import type { FerrobaseError } from '@ferrobase/client'
import type { ProviderStatus, ReadOnlyReason } from '@ferrobase/client/yjs'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'

/** Who a client says it is, in its presence and at its caret. */
export interface RoomUser {
    id: string
    name: string
    color: string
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
}
