import { makeNewRecord, type RecordOfDraft } from '@tinycld/core/client/lib/new-record'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface CommentDraft {
    body: string
    /** The comment that a save makes. It stays with the text, so a second try after a lost answer makes no second one. */
    record: RecordOfDraft
    /** The field takes the focus only when the user opens it, and not when it scrolls into the list again. */
    wantsFocus: boolean
}

interface CommentDraftState {
    drafts: Readonly<Record<string, CommentDraft>>
    /** Shows the field of a reply or of an edit. It keeps a text that is there already. */
    start: (key: string, body?: string) => void
    write: (key: string, body: string) => void
    noteFocus: (key: string) => void
    drop: (key: string) => void
}

const fresh = (body: string, wantsFocus: boolean): CommentDraft => ({
    body,
    wantsFocus,
    record: makeNewRecord(),
})

/**
 * The texts that nobody sent yet, until the app closes or the user changes. They are not on the device: a comment is
 * short, and a shared computer must not keep it. The key of a reply or an edit names its comment, and with such a key the
 * field shows.
 */
export const useCommentDraftStore = create<CommentDraftState>()(set => {
    const change = (key: string, next: (draft: CommentDraft | undefined) => CommentDraft) =>
        set(({ drafts }) => ({ drafts: { ...drafts, [key]: next(drafts[key]) } }))
    return {
        drafts: {},
        start: (key, body = '') =>
            change(key, draft => (draft ? { ...draft, wantsFocus: true } : fresh(body, true))),
        write: (key, body) =>
            change(key, draft => (draft ? { ...draft, body } : fresh(body, false))),
        noteFocus: key =>
            change(key, draft => (draft ? { ...draft, wantsFocus: false } : fresh('', false))),
        drop: key =>
            set(({ drafts: { [key]: _dropped, ...drafts } }) => ({
                drafts,
            })),
    }
})
resetOnUserChange(useCommentDraftStore)

export const replyKey = (threadId: string) => `reply:${threadId}`
export const editKey = (commentId: string) => `edit:${commentId}`
