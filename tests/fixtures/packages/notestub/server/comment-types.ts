// Proves in `tsc` that `bindComments` refuses a wrong collection, field and path. Nothing imports this file.
import { bindComments, type CommentServer } from '@tinycld/core/server/comments'

const collection = 'notestub/comments'
const target = { collection: 'notestub/notes', field: 'note' } as const
const type = 'comment_mention'
const pathOf = () => '/a/notestub'

export function wrongUses(server: CommentServer) {
    bindComments(server, { collection, target, type, pathOf })
    // @ts-expect-error: the notes do not have the fields of a comment
    bindComments(server, { collection: 'notestub/notes', target, type, pathOf })
    // @ts-expect-error: no such collection
    bindComments(server, { collection: 'notestub/coments', target, type, pathOf })
    // @ts-expect-error: no such field of a comment
    bindComments(server, { collection, target: { ...target, field: 'card' }, type, pathOf })
    // @ts-expect-error: no such record
    bindComments(server, { collection, target: { ...target, collection: 'notes' }, type, pathOf })
    // @ts-expect-error: a comment has no `card`
    bindComments(server, { collection, target, type, pathOf: ({ card }) => `/a/${card}` })
}
