import { makeNewRecord, type RecordOfDraft } from '@tinycld/core/client/lib/new-record'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface CommentDraft {
    body: string
    /** The comment that a save makes. It stays with the text, so a second try after a lost answer makes no second one. */
    record: RecordOfDraft
    /** The field takes the focus only when the user opens it, and not when it scrolls into the list again. */
    wantsFocus: boolean
    /** A save runs. It is here and not in the field, because the field can go away and come back before the answer. */
    isSending: boolean
}

interface CommentDraftState {
    drafts: Readonly<Record<string, CommentDraft>>
    /** Shows the field of a reply or of an edit. It keeps a text that is there already. */
    start: (key: string, body?: string) => void
    write: (key: string, body: string) => void
    noteFocus: (key: string) => void
    noteSending: (key: string, isSending: boolean) => void
    drop: (key: string) => void
}

const fresh = (body: string, wantsFocus: boolean): CommentDraft => ({
    body,
    wantsFocus,
    record: makeNewRecord(),
    isSending: false,
})

/**
 * The texts that nobody sent yet, until the app closes or the user changes. They are not on the device: a comment is
 * short, and a shared computer must not keep it. The key of a reply or an edit names its comment, and with such a key the
 * field shows.
 */
export const useCommentDraftStore = create<CommentDraftState>()(set => {
    const change = (key: string, next: (draft: CommentDraft | undefined) => CommentDraft) =>
        set(({ drafts }) => ({ drafts: { ...drafts, [key]: next(drafts[key]) } }))
    /** A draft that is gone stays away. */
    const patch = (key: string, part: Partial<CommentDraft>) =>
        set(({ drafts }) =>
            key in drafts ? { drafts: { ...drafts, [key]: { ...drafts[key], ...part } } } : {}
        )
    return {
        drafts: {},
        start: (key, body = '') =>
            change(key, draft => (draft ? { ...draft, wantsFocus: true } : fresh(body, true))),
        write: (key, body) =>
            change(key, draft => (draft ? { ...draft, body } : fresh(body, false))),
        noteFocus: key => patch(key, { wantsFocus: false }),
        noteSending: (key, isSending) => patch(key, { isSending }),
        drop: key =>
            set(({ drafts: { [key]: _dropped, ...drafts } }) => ({
                drafts,
            })),
    }
})
resetOnUserChange(useCommentDraftStore)

const REPLY = 'reply:'
export const replyKey = (threadId: string) => REPLY + threadId
export const editKey = (commentId: string) => `edit:${commentId}`

/** One text, because a selector that gives a new list each time would make its component render again without end. */
const threadsWithReply = ({ drafts }: CommentDraftState) =>
    Object.keys(drafts)
        .filter(key => key.startsWith(REPLY))
        .map(key => key.slice(REPLY.length))
        .join(' ')

/** The threads with an open field for a reply. */
export function useThreadsWithReply(): string[] {
    const ids = useCommentDraftStore(threadsWithReply)
    return ids === '' ? [] : ids.split(' ')
}

/** Saves the text of a draft. The draft goes away only after a save that worked, and `watchSent` tells it. */
export async function sendDraft(
    key: string,
    save: (written: { body: string; record: RecordOfDraft }) => Promise<unknown>,
    onError: (error: unknown) => void
): Promise<void> {
    const { drafts, noteSending, drop } = useCommentDraftStore.getState()
    const draft = drafts[key]
    if (draft === undefined || draft.isSending) return
    // After a change of the user, a draft with this key is of the other one
    const isSame = () => useCommentDraftStore.getState().drafts[key]?.record === draft.record
    noteSending(key, true)
    try {
        await save({ body: draft.body, record: draft.record })
    } catch (error) {
        if (isSame()) noteSending(key, false)
        onError(error)
        return
    }
    if (isSame()) drop(key)
}

/** Calls `onSent` after a save that worked. The field that listens can be another one than the field that sent the text. */
export const watchSent = (key: string, onSent: () => void) =>
    useCommentDraftStore.subscribe((now, before) => {
        if (before.drafts[key]?.isSending && !(key in now.drafts)) onSent()
    })
