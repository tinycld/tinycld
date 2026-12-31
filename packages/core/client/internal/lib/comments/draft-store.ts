import type { CommentFilter } from '@tinycld/core/client/internal/lib/comments/drawer-rows'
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
    /** The text that the field began with: the comment of an edit, else nothing. */
    original: string
    /** The document of a reply or an edit that the user started in a drawer. */
    document?: string
    /** The chip in which the user opened the field. The thread stays there until the draft ends. */
    filter?: CommentFilter
}

/** Where the user opened the field of a reply or an edit. */
export interface DraftPlace {
    document: string
    filter: CommentFilter
    /** The text of the comment that an edit changes. */
    body?: string
}

interface CommentDraftState {
    drafts: Readonly<Record<string, CommentDraft>>
    /** Shows the field of a reply or of an edit. It keeps a text that is there already. */
    start: (key: string, place: DraftPlace) => void
    /** The threads of these drafts go to the chip of their state again. */
    unpin: (keys: readonly string[]) => void
    /** The same for each field of the document with no text of the user. */
    unpinUntyped: (document: string) => void
    write: (key: string, body: string) => void
    noteFocus: (key: string) => void
    noteSending: (key: string, isSending: boolean) => void
    drop: (key: string) => void
}

/** It has a text that is lost when nobody sees it. An edit with no change has none. */
const isTypedDraft = ({ body, original }: CommentDraft) => body.trim() !== '' && body !== original

const fresh = (body: string, wantsFocus: boolean): CommentDraft => ({
    body,
    wantsFocus,
    record: makeNewRecord(),
    isSending: false,
    original: '',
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
        start: (key, { document, filter, body = '' }) =>
            change(key, draft => ({
                ...(draft ?? { ...fresh(body, true), original: body }),
                wantsFocus: true,
                document,
                filter,
            })),
        unpin: keys => {
            for (const key of keys) patch(key, { filter: undefined })
        },
        unpinUntyped: document =>
            set(({ drafts }) => ({
                drafts: Object.fromEntries(
                    Object.entries(drafts).map(([key, draft]) => [
                        key,
                        draft.document !== document || isTypedDraft(draft)
                            ? draft
                            : { ...draft, filter: undefined },
                    ])
                ),
            })),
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

export const isReplyKey = (key: string) => key.startsWith(REPLY)
/** The comment or the thread that the key of a draft names. */
export const idOfKey = (key: string) => key.slice(key.indexOf(':') + 1)

/**
 * The drafts of a document, each as `key=chip=hasTypedText`. One text, because a selector that gives a new list each
 * time would make its component render again without end, and this one must not change with each letter.
 */
const draftsOf =
    (document: string) =>
    ({ drafts }: CommentDraftState) =>
        Object.entries(drafts)
            .filter(([, draft]) => draft.document === document)
            .map(([key, draft]) => `${key}=${draft.filter ?? ''}=${isTypedDraft(draft) ? '1' : ''}`)
            .join(' ')

export interface OpenDraft {
    key: string
    filter?: CommentFilter
    /** See `isTypedDraft`. */
    isTyped: boolean
}

/** The replies and edits that the user started in this document. */
export function useDraftsOfDocument(document: string): OpenDraft[] {
    const text = useCommentDraftStore(draftsOf(document))
    if (text === '') return []
    return text.split(' ').map(one => {
        const [key, filter, isTyped] = one.split('=')
        return {
            key,
            filter: (filter || undefined) as CommentFilter | undefined,
            isTyped: !!isTyped,
        }
    })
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
