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
    // "Open again" gives the room a new document. `useRichEditor` makes a new editor for it, so this needs no `key`
    return <SharedBody doc={doc} awareness={awareness} user={user} canEdit={canEdit} />
}
