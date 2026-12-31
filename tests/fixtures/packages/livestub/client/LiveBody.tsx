import { EditorScrollView } from '@tinycld/core/client/components/editor/EditorScrollView'
import { useRichEditor } from '@tinycld/core/client/lib/editor/rich'
import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'

interface SharedBodyProps {
    doc: NonNullable<DocumentRoom['doc']>
    awareness: NonNullable<DocumentRoom['awareness']>
    user: NonNullable<DocumentRoom['user']>
    canEdit: boolean
}

function SharedBody({ doc, awareness, user, canEdit }: SharedBodyProps) {
    const { EditorComponent } = useRichEditor({
        contentFormat: 'markdown',
        editable: canEdit,
        accessibilityLabel: 'Body',
        // The field is the root of the derived text in the schema
        collab: { document: doc, field: 'prosemirror', awareness, user },
    })
    return (
        <EditorScrollView className="flex-1">
            <EditorComponent />
        </EditorScrollView>
    )
}

/** The editor of core on the shared document. It waits for the name, which the editor takes for its caret once. */
export function LiveBody({ room }: { room: DocumentRoom }) {
    const { doc, awareness, user, canEdit } = room
    if (doc === null || awareness === null || user === undefined) return null
    // The editor takes the document one time, and "Open again" gives the room a new one
    return (
        <SharedBody key={doc.guid} doc={doc} awareness={awareness} user={user} canEdit={canEdit} />
    )
}
