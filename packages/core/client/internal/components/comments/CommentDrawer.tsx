import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import {
    type CommentActions,
    CommentItem,
    GroupHeader,
    ThreadFooter,
} from '@tinycld/core/client/internal/components/comments/CommentThread'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    type CommentDrawerGroup,
    type CommentFilter,
    countThreads,
    type DrawerRow,
    drawerRows,
    filterOfThread,
} from '@tinycld/core/client/internal/lib/comments/drawer-rows'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Drawer, DrawerBackdrop, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { BaseCommentRow } from '@tinycld/core/shared/lib/comments'
import { X } from 'lucide-react-native'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

const TITLE = 'Comments'

export interface CommentDrawerProps extends CommentActions {
    isOpen: boolean
    onClose: () => void
    /** The places of the document in their order, each with its threads. */
    groups: readonly CommentDrawerGroup[]
    /** The comments are not there yet. */
    isLoading?: boolean
    /** The author of a comment can edit and delete it. Null for a visitor with no account. */
    currentUserId: string | null
    /** The drawer scrolls to this thread and marks it. */
    focusedThreadId: string | null
    /** For a person who can only read the comments. */
    isReadOnly?: boolean
}

type ContentProps = Omit<CommentDrawerProps, 'isOpen'>

/** The threads of a document: a panel at the right, or a sheet on a phone. */
export function CommentDrawer({ isOpen, ...content }: CommentDrawerProps) {
    const isPhone = useBreakpoint() === 'mobile'
    if (isPhone)
        return (
            <Sheet isOpen={isOpen} onClose={content.onClose} label={TITLE} fillsHost>
                <View className="min-h-0 flex-1 px-4">
                    <Content {...content} />
                </View>
            </Sheet>
        )
    return (
        <Drawer isOpen={isOpen} onClose={content.onClose} anchor="right">
            <DrawerBackdrop />
            <DrawerContent aria-label={TITLE}>
                <Content {...content} />
            </DrawerContent>
        </Drawer>
    )
}

/**
 * The chip that is on. A thread that the user came for turns on its own chip one time. After that, a change of the thread
 * does not move the list: the user can resolve it and go on to the next one.
 */
function useCommentFilter(groups: readonly CommentDrawerGroup[], focusedThreadId: string | null) {
    const [filter, setFilter] = useState<CommentFilter>('open')
    const [shownThreadId, setShownThreadId] = useState<string | null>(null)
    if (focusedThreadId !== shownThreadId) {
        const wanted = filterOfThread(groups, focusedThreadId)
        // Its comments can come later
        if (wanted !== null || focusedThreadId === null) setShownThreadId(focusedThreadId)
        if (wanted !== null) setFilter(wanted)
    }
    return { filter, setFilter }
}

type CommentRow = Extract<DrawerRow, { kind: 'comment' }>

function Content(props: ContentProps) {
    const { groups, isLoading = false, focusedThreadId, onClose, onDelete } = props
    const { filter, setFilter } = useCommentFilter(groups, focusedThreadId)
    const [deleting, setDeleting] = useState<CommentRow | null>(null)
    const closeButton = useRef<ViewInstance>(null)
    const confirmDelete = () => {
        if (deleting) onDelete(deleting.comment.id)
        setDeleting(null)
    }
    return (
        <>
            <Header closeButton={closeButton} onClose={onClose} />
            <Chips groups={groups} filter={filter} onChange={setFilter} />
            <CommentList
                {...props}
                isLoading={isLoading}
                filter={filter}
                onAskDelete={setDeleting}
            />
            <ConfirmDialog
                isOpen={deleting !== null}
                onClose={() => setDeleting(null)}
                onConfirm={confirmDelete}
                title="Delete this comment?"
                message={deletionText(deleting?.replyCount ?? 0)}
                confirmLabel="Delete"
                isDestructive
                // The button of the deleted comment is gone
                onRestoreFocus={() => closeButton.current?.focus()}
            />
        </>
    )
}

function deletionText(replyCount: number): string {
    const final = 'You cannot get it back.'
    if (replyCount === 0) return final
    const replies = replyCount === 1 ? '1 reply' : `${replyCount} replies`
    return `This also deletes the thread, with ${replies}. ${final}`
}

interface HeaderProps {
    closeButton: RefObject<ViewInstance | null>
    onClose: () => void
}

function Header({ closeButton, onClose }: HeaderProps) {
    return (
        <View className="flex-row items-center gap-2">
            <Text
                accessibilityRole="header"
                numberOfLines={1}
                className="min-w-0 flex-1 text-xl font-semibold text-foreground"
            >
                {TITLE}
            </Text>
            <RowAction ref={closeButton} label="Close comments" icon={X} onPress={onClose} />
        </View>
    )
}

const CHIPS: { filter: CommentFilter; label: string; none: string }[] = [
    { filter: 'open', label: 'Open', none: 'No open comments' },
    { filter: 'resolved', label: 'Resolved', none: 'No resolved comments' },
    { filter: 'orphaned', label: 'Orphaned', none: 'No orphaned comments' },
]

interface ChipsProps {
    groups: readonly CommentDrawerGroup[]
    filter: CommentFilter
    onChange: (filter: CommentFilter) => void
}

function Chips({ groups, filter, onChange }: ChipsProps) {
    const counts = countThreads(groups)
    // Most documents have no orphan, and the word means nothing to most users
    const shown = CHIPS.filter(
        chip => chip.filter !== 'orphaned' || counts.orphaned > 0 || filter === 'orphaned'
    )
    const chips = shown.map(chip => (
        <Chip
            key={chip.filter}
            text={`${chip.label} ${counts[chip.filter]}`}
            isOn={chip.filter === filter}
            onPress={() => onChange(chip.filter)}
        />
    ))
    return <View className="flex-row flex-wrap gap-2 pb-2 pt-1">{chips}</View>
}

function Chip({ text, isOn, onPress }: { text: string; isOn: boolean; onPress: () => void }) {
    const minHeight = useTouchTarget() || 'min-h-8'
    const [box, color] = isOn
        ? ['border-primary bg-primary', 'text-primary-foreground']
        : ['border-border bg-background', 'text-foreground']
    return (
        <Pressable
            accessibilityRole="button"
            {...pressedA11y(isOn)}
            onPress={onPress}
            className={`${minHeight} justify-center rounded-full border px-3 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring ${box}`}
        >
            <Text className={`text-sm ${color}`}>{text}</Text>
        </Pressable>
    )
}

interface CommentListProps extends ContentProps {
    isLoading: boolean
    filter: CommentFilter
    onAskDelete: (row: CommentRow) => void
}

function emptyText(groups: readonly CommentDrawerGroup[], filter: CommentFilter): string {
    const isEmpty = groups.every(({ threads }) => threads.length === 0)
    if (isEmpty) return 'No comments yet'
    return CHIPS.find(chip => chip.filter === filter)?.none ?? ''
}

/** Only the rows on the screen are in the page: a document can have hundreds of comments. */
function CommentList({ isLoading, groups, filter, focusedThreadId, ...props }: CommentListProps) {
    const rows = drawerRows(groups, filter)
    const { list, onLoad } = useScrollToThread(rows, focusedThreadId)
    if (isLoading) return <LoadingState message="Loading comments…" />
    if (rows.length === 0) return <EmptyState message={emptyText(groups, filter)} />
    return (
        <View className="min-h-0 flex-1">
            <FlashList<DrawerRow>
                // A list that stays keeps the place of the other chip
                key={filter}
                ref={list}
                data={rows}
                keyExtractor={({ key }) => key}
                getItemType={({ kind }) => kind}
                // The key: a row that comes into view takes the place of another one, and must not take its state
                renderItem={({ item }) => (
                    <Row key={item.key} row={item} focusedThreadId={focusedThreadId} {...props} />
                )}
                onLoad={onLoad}
                // At the right, the list would cut the focus ring of a field
                contentContainerStyle={{ paddingBottom: 24, paddingRight: 4 }}
                // Else the list scrolls when a comment of another person comes in
                maintainVisibleContentPosition={{ disabled: true }}
                keyboardShouldPersistTaps="handled"
            />
        </View>
    )
}

/** Scrolls to the thread that the user came for, one time, when its rows are there. */
function useScrollToThread(rows: readonly DrawerRow[], threadId: string | null) {
    const list = useRef<FlashListRef<DrawerRow>>(null)
    const [isLoaded, setIsLoaded] = useState(false)
    const doneFor = useRef<string | null>(null)
    const index = threadId === null ? -1 : rows.findIndex(({ key }) => key === threadId)
    useEffect(() => {
        if (threadId === null) doneFor.current = null
        if (!isLoaded || index < 0 || doneFor.current === threadId) return
        doneFor.current = threadId
        void list.current?.scrollToIndex({ index, animated: false })
    }, [isLoaded, index, threadId])
    return { list, onLoad: () => setIsLoaded(true) }
}

interface RowProps extends Omit<CommentListProps, 'isLoading' | 'groups' | 'filter'> {
    row: DrawerRow
}

function Row({ row, focusedThreadId, currentUserId, isReadOnly = false, ...actions }: RowProps) {
    if (row.kind === 'group') return <GroupHeader group={row.group} onJump={actions.onJump} />
    if (row.kind === 'footer')
        return (
            <ThreadFooter
                row={row}
                isFocused={row.thread.root.id === focusedThreadId}
                isReadOnly={isReadOnly}
                actions={actions}
            />
        )
    return (
        <CommentItem
            row={row}
            isOwn={isOwn(row.comment, currentUserId) && !isReadOnly}
            isFocused={row.threadId === focusedThreadId}
            onEdit={actions.onEdit}
            onAskDelete={actions.onAskDelete}
        />
    )
}

const isOwn = ({ author }: BaseCommentRow, userId: string | null) =>
    userId !== null && author === userId
