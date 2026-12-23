import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'

/** A live room of a document, as the editor and the presence list read it. */
export interface RealtimeRoom {
    doc: Y.Doc | null
    awareness: Awareness | null
    status: 'connecting' | 'connected' | 'offline' | 'refused'
}
