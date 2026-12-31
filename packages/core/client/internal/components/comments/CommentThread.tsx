import { CommentComposer } from '@tinycld/core/client/internal/components/comments/CommentComposer'
import {
    CommentAuthorLine,
    CommentText,
    WithPersonName,
} from '@tinycld/core/client/internal/components/comments/PersonName'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    type DraftPlace,
    editKey,
    replyKey,
    useCommentDraftStore,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import type {
    CommentDrawerGroup,
    DrawerRow,
} from '@tinycld/core/client/internal/lib/comments/drawer-rows'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import type { WrittenComment } from '@tinycld/core/client/lib/use-comment-mutations'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import type { BaseCommentRow } from '@tinycld/core/shared/lib/comments'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { LocateFixed, Pencil, Trash2 } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

/** What the drawer can do with the comments. Give `mutateAsync`, which tells the user of a failure. */
export interface CommentActions {
    onReply: (
        group: CommentDrawerGroup,
        threadId: string,
        reply: WrittenComment
    ) => Promise<unknown>
    onEdit: (commentId: string, body: string) => Promise<unknown>
    onDelete: (commentId: string) => void
    onResolve: (threadId: string) => void
    onReopen: (threadId: string) => void
    /** Shows the place in the document. */
    onJump?: (group: CommentDrawerGroup) => void
}

type RowOf<Kind extends DrawerRow['kind']> = Extract<DrawerRow, { kind: Kind }>

export function GroupHeader({
    group,
    onJump,
}: {
    group: CommentDrawerGroup
    onJump?: (group: CommentDrawerGroup) => void
}) {
    return (
        <View className="flex-row items-center gap-2 pb-1 pt-3">
            <View className="min-w-0 flex-1 gap-0.5">
                <Text
                    accessibilityRole="header"
                    numberOfLines={1}
                    className="text-sm font-semibold text-muted-foreground"
                >
                    {group.label}
                </Text>
                <Quote text={group.quotedText} />
            </View>
            <JumpButton group={group} onJump={onJump} />
        </View>
    )
}

function Quote({ text }: { text: string | undefined }) {
    if (!text) return null
    return (
        <Text
            numberOfLines={2}
            className="border-l-2 border-border pl-2 text-sm italic text-muted-foreground"
        >
            {text}
        </Text>
    )
}

function JumpButton({
    group,
    onJump,
}: {
    group: CommentDrawerGroup
    onJump?: (group: CommentDrawerGroup) => void
}) {
    if (!onJump || group.isOrphaned) return null
    return (
        <RowAction
            label={`Show ${group.label} in the document`}
            icon={LocateFixed}
            onPress={() => onJump(group)}
        />
    )
}

/** A field of this thread closed. It calls `focusBack`, unless the thread leaves the chip with that close. */
export type OnFieldClosed = (threadId: string, focusBack: () => void) => void

/** Gives the focus back to the button that a field took the place of. */
function useFocusBack() {
    const isWaiting = useRef(false)
    const ref = (button: ViewInstance | null) => {
        if (button === null || !isWaiting.current) return
        isWaiting.current = false
        moveFocus(button)
    }
    const ask = () => {
        isWaiting.current = true
    }
    return { ref, ask }
}

interface CommentItemProps {
    row: RowOf<'comment'>
    isOwn: boolean
    isFocused: boolean
    onEdit: CommentActions['onEdit']
    onAskDelete: (row: RowOf<'comment'>) => void
    /** The document and the chip, for a field that the user opens here. */
    place: DraftPlace
    onFieldClosed: OnFieldClosed
}

/** The left line keeps a thread together, and the thread that the user came for has a stronger one. */
export const threadFrame = (isFocused: boolean) =>
    `border-l-2 pl-3 ${isFocused ? 'border-primary bg-foreground/5' : 'border-border'}`

export function CommentItem(props: CommentItemProps) {
    const { row, isOwn, isFocused, onEdit, onAskDelete, place, onFieldClosed } = props
    const { comment, isRoot } = row
    const isEditing = useCommentDraftStore(({ drafts }) => editKey(comment.id) in drafts)
    const edit = useFocusBack()
    const startEdit = () =>
        useCommentDraftStore.getState().start(editKey(comment.id), { ...place, body: comment.body })
    return (
        <View
            testID="comment"
            aria-current={isFocused && isRoot ? 'true' : undefined}
            className={`${threadFrame(isFocused)} ${isRoot ? 'pt-2' : 'pt-1'}`}
        >
            <View className={`gap-1 ${isRoot ? '' : 'pl-4'}`}>
                <View className="min-h-9 flex-row items-center gap-2">
                    <CommentAuthorLine userId={comment.author} storedName={comment.author_name} />
                    <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={1}>
                        {formatTimeAgo(comment.created_at)}
                    </Text>
                    <OwnActions
                        isVisible={isOwn && !isEditing}
                        comment={comment}
                        editRef={edit.ref}
                        onEdit={startEdit}
                        onDelete={() => onAskDelete(row)}
                    />
                </View>
                <CommentBody
                    comment={comment}
                    isEditing={isOwn && isEditing}
                    onEdit={onEdit}
                    onDone={() => onFieldClosed(row.threadId, edit.ask)}
                />
            </View>
        </View>
    )
}

interface OwnActionsProps {
    isVisible: boolean
    comment: BaseCommentRow
    editRef: (button: ViewInstance | null) => void
    onEdit: () => void
    onDelete: () => void
}

function OwnActions({ isVisible, comment, editRef, onEdit, onDelete }: OwnActionsProps) {
    if (!isVisible) return null
    const buttons = (name: string) => (
        <View className="flex-row">
            <RowAction
                ref={editRef}
                label={`Edit comment by ${name}`}
                icon={Pencil}
                onPress={onEdit}
            />
            <RowAction label={`Delete comment by ${name}`} icon={Trash2} onPress={onDelete} />
        </View>
    )
    return (
        <WithPersonName userId={comment.author} storedName={comment.author_name}>
            {buttons}
        </WithPersonName>
    )
}

interface CommentBodyProps {
    comment: BaseCommentRow
    isEditing: boolean
    onEdit: CommentActions['onEdit']
    onDone: () => void
}

function CommentBody({ comment, isEditing, onEdit, onDone }: CommentBodyProps) {
    if (!isEditing) return <CommentText body={comment.body} />
    return (
        <DraftComposer
            draftKey={editKey(comment.id)}
            label="Edit comment text"
            submitLabel="Save"
            onSubmit={({ body }) => onEdit(comment.id, body)}
            onDone={onDone}
        />
    )
}

interface DraftComposerProps {
    draftKey: string
    label: string
    submitLabel: string
    onSubmit: (written: WrittenComment) => Promise<unknown>
    onDone: () => void
}

/** The field of a draft that the user started here. */
function DraftComposer(props: DraftComposerProps) {
    const wantsFocus = useCommentDraftStore(
        ({ drafts }) => drafts[props.draftKey]?.wantsFocus ?? false
    )
    return <CommentComposer {...props} canCancel autoFocus={wantsFocus} />
}

interface ThreadFooterProps {
    row: RowOf<'footer'>
    isFocused: boolean
    isReadOnly: boolean
    actions: CommentActions
    place: DraftPlace
    onFieldClosed: OnFieldClosed
}

export function ThreadFooter(props: ThreadFooterProps) {
    const { isFocused, isReadOnly, actions, place, onFieldClosed } = props
    const { group, thread } = props.row
    const { id, author, author_name } = thread.root
    const isReplying = useCommentDraftStore(({ drafts }) => replyKey(id) in drafts)
    const reply = useFocusBack()
    if (isReadOnly)
        return (
            <View className="pb-4">
                <View className={`${threadFrame(isFocused)} h-2`} />
            </View>
        )
    const startReply = () => useCommentDraftStore.getState().start(replyKey(id), place)
    const parts = (name: string) => (
        <>
            <ReplyField
                isVisible={isReplying}
                threadId={id}
                label={`Reply to ${name}`}
                onSubmit={written => actions.onReply(group, id, written)}
                onDone={() => onFieldClosed(id, reply.ask)}
            />
            <View className="flex-row gap-2">
                <ReplyButton
                    isVisible={!isReplying}
                    label={`Reply to ${name}`}
                    buttonRef={reply.ref}
                    onPress={startReply}
                />
                <ResolveButton
                    isResolved={thread.resolvedAt !== null}
                    name={name}
                    onResolve={() => actions.onResolve(id)}
                    onReopen={() => actions.onReopen(id)}
                />
            </View>
        </>
    )
    // The space to the next thread is a padding: the list does not measure a margin
    return (
        <View className="pb-4">
            <View className={`${threadFrame(isFocused)} gap-2 py-1`}>
                <WithPersonName userId={author} storedName={author_name}>
                    {parts}
                </WithPersonName>
            </View>
        </View>
    )
}

interface ReplyFieldProps {
    isVisible: boolean
    threadId: string
    label: string
    onSubmit: (written: WrittenComment) => Promise<unknown>
    onDone: () => void
}

function ReplyField({ isVisible, threadId, ...composer }: ReplyFieldProps) {
    if (!isVisible) return null
    return (
        <View className="pt-1">
            <DraftComposer draftKey={replyKey(threadId)} submitLabel="Send reply" {...composer} />
        </View>
    )
}

interface ReplyButtonProps {
    isVisible: boolean
    /** With the name, because each thread has this button. */
    label: string
    buttonRef: (button: ViewInstance | null) => void
    onPress: () => void
}

function ReplyButton({ isVisible, label, buttonRef, onPress }: ReplyButtonProps) {
    const className = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            // The type of the library says that the ref gets the props, and it gets the view
            ref={buttonRef as unknown as Ref<never>}
            size="sm"
            variant="outline"
            accessibilityLabel={label}
            onPress={onPress}
            className={className}
        >
            <ButtonText>Reply</ButtonText>
        </Button>
    )
}

interface ResolveButtonProps {
    isResolved: boolean
    /** Of the author of the thread. */
    name: string
    onResolve: () => void
    onReopen: () => void
}

function ResolveButton({ isResolved, name, onResolve, onReopen }: ResolveButtonProps) {
    const className = useTouchTarget()
    const text = isResolved ? 'Reopen' : 'Resolve'
    return (
        <ServerActionButton
            size="sm"
            variant="ghost"
            accessibilityLabel={`${text} the thread of ${name}`}
            onPress={isResolved ? onReopen : onResolve}
            className={className}
        >
            <ButtonText>{text}</ButtonText>
        </ServerActionButton>
    )
}
