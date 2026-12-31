import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { queryFailure } from '@tinycld/core/client/lib/query-failure'
import { useCommentsDrawerStore } from '@tinycld/core/client/lib/stores/comments-drawer-store'
import { useBaseCommentMutations } from '@tinycld/core/client/lib/use-comment-mutations'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { CommentComposer, CommentDrawer, CommentMarkdown } from '@tinycld/core/client/ui/comments'
import {
    type BaseCommentRow,
    buildThreads,
    groupCommentsByKey,
} from '@tinycld/core/shared/lib/comments'
import type { Href } from 'one'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'

const PACKAGE = 'notestub'
/** The parts of a note that a comment can be about. A comment of another part is an orphan. */
const PLACES: Record<string, string> = { title: 'Title' }

interface CommentPlace {
    note: string
    place: string
}

const useComments = () => usePackage(PACKAGE).collection(schema.comments)

function useCommentMutations() {
    const { user } = useAuth()
    const comments = useComments()
    return useBaseCommentMutations({
        collection: comments,
        insertRow: (row: BaseCommentRow & CommentPlace) => comments.insert(row),
        updateRow: (id, change) =>
            comments.update(id, draft => {
                Object.assign(draft, change)
            }),
        deleteRow: id => comments.delete(id),
        author: user,
    })
}

const showComments = (note: string, threadId?: string) =>
    useCommentsDrawerStore.getState().open({ package: PACKAGE, targetId: note, threadId })

/** A note, with the field for a new comment and the way to its comments. */
export function NoteRow({ id, title }: { id: string; title: string }) {
    const [isWriting, setIsWriting] = useState(false)
    const [isMarkdown, setIsMarkdown] = useState(false)
    return (
        <View className="gap-2">
            <View className="flex-row flex-wrap items-center gap-2">
                <Text nativeID={id} testID="notestub-note" className="text-foreground">
                    {title}
                </Text>
                <PressableLink
                    testID={`note-open-${id}`}
                    accessibilityLabel={`Open ${title}`}
                    href={`${packageHref(PACKAGE)}/${id}` as Href}
                >
                    <Text className="text-link">Open</Text>
                </PressableLink>
                <Button
                    size="sm"
                    variant="outline"
                    accessibilityLabel={`Comment on ${title}`}
                    onPress={() => setIsWriting(true)}
                >
                    <ButtonText>Comment</ButtonText>
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={`Show comments of ${title}`}
                    onPress={() => showComments(id)}
                >
                    <ButtonText>Show comments</ButtonText>
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={`Show comments of ${title} as Markdown`}
                    onPress={() => setIsMarkdown(!isMarkdown)}
                >
                    <ButtonText>Markdown</ButtonText>
                </Button>
            </View>
            <MarkdownComments isVisible={isMarkdown} note={id} />
            <NewComment isVisible={isWriting} note={id} onDone={() => setIsWriting(false)} />
        </View>
    )
}

/** A list of its own, as a package makes it whose comments are Markdown. */
function MarkdownComments({ isVisible, note }: { isVisible: boolean; note: string }) {
    if (!isVisible) return null
    return <MarkdownList note={note} />
}

function MarkdownList({ note }: { note: string }) {
    const comments = useComments()
    const { data } = useLiveQuery({
        queryKey: ['notestub-markdown-comments', note],
        query: q => q.from({ comment: comments }).where(({ comment }) => eq(comment.note, note)),
    })
    const rows = data?.map(({ id, body }) => <CommentMarkdown key={id} body={body} />)
    return <View testID="markdown-comments">{rows}</View>
}

interface NewCommentProps {
    isVisible: boolean
    note: string
    onDone: () => void
}

function NewComment({ isVisible, note, onDone }: NewCommentProps) {
    const { add } = useCommentMutations()
    if (!isVisible) return null
    return (
        <CommentComposer
            draftKey={`new:${note}`}
            onSubmit={written => add.mutateAsync({ ...written, place: { note, place: 'title' } })}
            onDone={onDone}
            canCancel
            autoFocus
        />
    )
}

/** A notification opens the page with the thread in the address. */
function useThreadOfAddress() {
    const { note, thread } = useUrl<{ note?: string; thread?: string }>().params
    useEffect(() => {
        if (note === undefined) return
        showComments(note, thread)
        // Without them in the address, the same notification opens the thread again
        openPage(packageHref(PACKAGE) as Href, { action: 'replace' })
    }, [note, thread])
}

/** The comments of the note that the user chose. The page has it one time. */
export function NoteComments() {
    useThreadOfAddress()
    const isOpen = useCommentsDrawerStore(s => s.isOpen && s.target?.package === PACKAGE)
    const note = useCommentsDrawerStore(s =>
        s.target?.package === PACKAGE ? s.target.targetId : null
    )
    const [isReadOnly, setIsReadOnly] = useState(false)
    return (
        <>
            <Button
                size="sm"
                variant="ghost"
                className="self-start"
                onPress={() => setIsReadOnly(!isReadOnly)}
            >
                <ButtonText>{isReadOnly ? 'Write comments' : 'Only read comments'}</ButtonText>
            </Button>
            <CommentsOfNote key={note} note={note} isOpen={isOpen} isReadOnly={isReadOnly} />
        </>
    )
}

interface CommentsOfNoteProps {
    note: string | null
    isOpen: boolean
    isReadOnly: boolean
}

function CommentsOfNote({ note, ...props }: CommentsOfNoteProps) {
    if (note === null) return null
    return <NoteDrawer note={note} {...props} />
}

function NoteDrawer({ note, isOpen, isReadOnly }: CommentsOfNoteProps & { note: string }) {
    const { user } = useAuth()
    const comments = useComments()
    const focusedThreadId = useCommentsDrawerStore(s => s.focusedThreadId)
    const close = useCommentsDrawerStore(s => s.close)
    const { data, isLoading, ...query } = useLiveQuery({
        queryKey: ['notestub-comments', note],
        query: q => q.from({ comment: comments }).where(({ comment }) => eq(comment.note, note)),
    })
    const { isError, retry } = queryFailure(comments, query, 'notestub.comments')
    const { reply, editBody, resolve, reopen, remove } = useCommentMutations()
    const groups = [...groupCommentsByKey(data ?? [], ({ place }) => place)].map(([key, rows]) => ({
        key,
        label: PLACES[key] ?? 'A part that is gone',
        threads: buildThreads(rows),
        isOrphaned: !(key in PLACES),
    }))
    return (
        <CommentDrawer
            isOpen={isOpen}
            onClose={close}
            groups={groups}
            isLoading={isLoading}
            isError={isError}
            onRetry={() => void retry()}
            isReadOnly={isReadOnly}
            documentId={note}
            currentUserId={user.id}
            focusedThreadId={focusedThreadId}
            onReply={(group, threadId, written) =>
                reply.mutateAsync({ ...written, threadId, place: { note, place: group.key } })
            }
            onEdit={(id, body) => editBody.mutateAsync({ id, body })}
            onDelete={remove.mutate}
            onResolve={resolve.mutate}
            onReopen={reopen.mutate}
        />
    )
}
