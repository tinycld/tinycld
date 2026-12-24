import type { FerrobaseCollection } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import type { Transaction } from '@tanstack/db'
import { nameOf } from '@tinycld/core/client/internal/lib/comments/find-candidates'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type RecordOfDraft, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import type { BaseCommentRow } from '@tinycld/core/shared/lib/comments'

/** A comment that somebody wrote in a `CommentComposer` or in the `CommentDrawer`. */
export interface WrittenComment {
    body: string
    /** Give it to `add` or `reply` as it is: it keeps a second try from making a second comment. */
    record: RecordOfDraft
}

export interface CommentAuthor {
    id: string
    name: string
    email?: string | null
}

type CommentChange = Partial<Pick<BaseCommentRow, 'body' | 'resolved_at'>>

export interface BaseCommentMutationArgs<C extends CollectionHandle, Place extends object> {
    /** The comment collection of the package. */
    collection: FerrobaseCollection<C>
    /** `place` has the fields that only this package has, such as the document. */
    insertRow: (row: BaseCommentRow & Place) => Transaction
    updateRow: (id: string, change: CommentChange) => Transaction
    deleteRow: (id: string) => Transaction
    author: CommentAuthor
}

/**
 * The writes of the comments of a package. The server makes the mentions of a comment from its body, in the hook where
 * the package calls `notifyMentions`, so there is no write for them here.
 *
 *     const { add } = useBaseCommentMutations({
 *         collection: comments,
 *         insertRow: row => comments.insert(row),
 *         updateRow: (id, change) => comments.update(id, draft => void Object.assign(draft, change)),
 *         deleteRow: id => comments.delete(id),
 *         author: user,
 *     })
 *     <CommentComposer onSubmit={written => add.mutateAsync({ ...written, place: { note } })} … />
 */
export function useBaseCommentMutations<C extends CollectionHandle, Place extends object>({
    collection,
    insertRow,
    updateRow,
    deleteRow,
    author,
}: BaseCommentMutationArgs<C, Place>) {
    const save = ({ body, record }: WrittenComment, parent_id: string | null, place: Place) =>
        saveNewRecord(collection, record, {
            insert: id =>
                insertRow({
                    ...place,
                    id,
                    parent_id,
                    body,
                    resolved_at: null,
                    author: author.id,
                    author_name: nameOf({ name: author.name, email: author.email ?? null }) || null,
                    created_at: Date.now(),
                }),
            change: id => updateRow(id, { body }),
        })

    const add = useMutation({
        mutationFn: ({ place, ...written }: WrittenComment & { place: Place }) =>
            save(written, null, place),
    })
    const reply = useMutation({
        mutationFn: ({
            threadId,
            place,
            ...written
        }: WrittenComment & { threadId: string; place: Place }) => save(written, threadId, place),
    })
    const editBody = useMutation({
        mutationFn: function* ({ id, body }: { id: string; body: string }) {
            yield updateRow(id, { body })
        },
    })
    /** The id is that of the first comment of the thread. */
    const resolve = useMutation({
        mutationFn: function* (id: string) {
            yield updateRow(id, { resolved_at: Date.now() })
        },
    })
    const reopen = useMutation({
        mutationFn: function* (id: string) {
            yield updateRow(id, { resolved_at: null })
        },
    })
    const remove = useMutation({
        mutationFn: function* (id: string) {
            yield deleteRow(id)
        },
    })
    return { add, reply, editBody, resolve, reopen, remove }
}
