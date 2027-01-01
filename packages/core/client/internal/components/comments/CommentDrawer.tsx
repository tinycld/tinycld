import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { AboveKeyboard } from '@tinycld/core/client/internal/components/AboveKeyboard'
import {
    type CommentActions,
    CommentItem,
    GroupHeader,
    type OnFieldClosed,
    ThreadFooter,
} from '@tinycld/core/client/internal/components/comments/CommentThread'
import { HiddenDrafts } from '@tinycld/core/client/internal/components/comments/HiddenDrafts'
import { useListReveal } from '@tinycld/core/client/internal/components/comments/use-list-reveal'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    editKey,
    replyKey,
    useCommentDraftStore,
    useDraftsOfDocument,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import {
    type CommentDrawerGroup,
    type CommentFilter,
    countThreads,
    type DrawerRow,
    drawerRows,
    filterOfThread,
    type KeptIn,
} from '@tinycld/core/client/internal/lib/comments/drawer-rows'
import { hiddenDrafts } from '@tinycld/core/client/internal/lib/comments/hidden-drafts'
import { CaretScrollContext } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Drawer, DrawerBackdrop, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { BaseCommentRow } from '@tinycld/core/shared/lib/comments'
import { X } from 'lucide-react-native'
import { type Ref, type RefObject, useEffect, useRef, useState } from 'react'
import {
    Keyboard,
    type LayoutChangeEvent,
    Platform,
    Pressable,
    Text,
    View,
    type ViewInstance,
} from 'react-native'

const TITLE = 'Comments'

export interface CommentDrawerProps extends CommentActions {
    isOpen: boolean
    onClose: () => void
    /** The places of the document in their order, each with its threads. */
    groups: readonly CommentDrawerGroup[]
    /** The comments are not there yet. */
    isLoading: boolean
    /** The comments did not load. With `onRetry`, it is the answer of `queryFailure`. */
    isError: boolean
    onRetry: () => void
    /** The document of the comments. A text that the user writes here shows only with this id. */
    documentId: string
    /** The author of a comment can edit and delete it. Null for a visitor with no account. */
    currentUserId: string | null
    /** The drawer scrolls to this thread and marks it. */
    focusedThreadId: string | null
    /** For a person who can only read the comments. */
    isReadOnly?: boolean
}

type ContentProps = Omit<CommentDrawerProps, 'isOpen'>

/** The threads of a document: a panel at the right, or a sheet on a phone. Give it a `key` with the id of the document. */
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
            <DrawerBackdrop hasOwnClose />
            <DrawerContent aria-label={TITLE}>
                <AboveKeyboard>
                    <Content {...content} />
                </AboveKeyboard>
            </DrawerContent>
        </Drawer>
    )
}

/**
 * The chip that is on. A thread that the user came for turns on its own chip one time. After that, a change of the thread
 * does not move the list: the user can resolve it and go on to the next one.
 */
function useCommentFilter(
    groups: readonly CommentDrawerGroup[],
    focusedThreadId: string | null,
    keptIn: KeptIn
) {
    const [filter, setFilter] = useState<CommentFilter>('open')
    const [shownThreadId, setShownThreadId] = useState<string | null>(null)
    if (focusedThreadId !== shownThreadId) {
        const wanted = filterOfThread(groups, focusedThreadId, keptIn)
        // Its comments can come later
        if (wanted !== null || focusedThreadId === null) setShownThreadId(focusedThreadId)
        if (wanted !== null) setFilter(wanted)
    }
    return { filter, setFilter }
}

type CommentRow = Extract<DrawerRow, { kind: 'comment' }>

/** A thread stays in the chip where the user opened a field of it. */
const keptInOf =
    (pins: ReadonlyMap<string, CommentFilter | undefined>): KeptIn =>
    ({ root, replies }) =>
        [replyKey(root.id), ...[root, ...replies].map(({ id }) => editKey(id))]
            .map(key => pins.get(key))
            .find(filter => filter !== undefined)

/** The same at the time of the call, before the next render. */
function keptInNow(): KeptIn {
    const { drafts } = useCommentDraftStore.getState()
    return keptInOf(new Map(Object.entries(drafts).map(([key, { filter }]) => [key, filter])))
}

/** The drafts of the document: which threads they keep in a chip, and which texts no field shows. */
function useDrafts(props: ContentProps) {
    const { documentId, groups, isLoading, isError, isReadOnly = false } = props
    const drafts = useDraftsOfDocument(documentId)
    const keptIn = keptInOf(new Map(drafts.map(({ key, filter }) => [key, filter])))
    // A field that the user left with no text keeps its thread only while the drawer is open
    useEffect(() => () => useCommentDraftStore.getState().unpinUntyped(documentId), [documentId])
    const hidden = hiddenDrafts({ drafts, groups, isReady: !isLoading && !isError, isReadOnly })
    /** After the user's own Resolve or Reopen, the thread goes to its chip, also with an open field. */
    const unpin = (threadId: string) => {
        const thread = groups
            .flatMap(group => group.threads)
            .find(({ root }) => root.id === threadId)
        if (!thread) return
        const edits = [thread.root, ...thread.replies].map(({ id }) => editKey(id))
        useCommentDraftStore.getState().unpin([replyKey(threadId), ...edits])
    }
    return { keptIn, hidden, unpin }
}

function Content(props: ContentProps) {
    const { groups, isError, focusedThreadId, onClose, onDelete } = props
    const { keptIn, hidden, unpin } = useDrafts(props)
    const { filter, setFilter } = useCommentFilter(groups, focusedThreadId, keptIn)
    const [deleting, setDeleting] = useState<CommentRow | null>(null)
    const closeButton = useRef<ViewInstance>(null)
    const activeChip = useRef<ViewInstance>(null)
    /** The button that has the focus goes away with its thread or its box. The next Tab from the chip goes to the list. */
    const focusChip = () => {
        if (activeChip.current) moveFocus(activeChip.current)
    }
    const moveThread = (move: (threadId: string) => void) => (threadId: string) => {
        unpin(threadId)
        move(threadId)
        focusChip()
    }
    /** A thread that leaves the chip takes its buttons with it. */
    const onFieldClosed: OnFieldClosed = (threadId, focusBack) => {
        if (filterOfThread(groups, threadId, keptInNow()) === filter) focusBack()
        else focusChip()
    }
    const confirmDelete = () => {
        if (deleting) onDelete(deleting.comment.id)
        setDeleting(null)
    }
    const { isLow, onLayout } = useIsLow()
    return (
        <View onLayout={onLayout} className="min-h-0 flex-1">
            <View className={isLow ? 'hidden' : ''}>
                <Header closeButton={closeButton} onClose={onClose} />
                <Chips
                    isVisible={!isError}
                    activeRef={activeChip}
                    groups={groups}
                    keptIn={keptIn}
                    filter={filter}
                    onChange={setFilter}
                />
            </View>
            <HiddenDrafts drafts={hidden} onDiscard={focusChip} />
            <CommentList
                {...props}
                filter={filter}
                keptIn={keptIn}
                onAskDelete={setDeleting}
                onFieldClosed={onFieldClosed}
                onResolve={moveThread(props.onResolve)}
                onReopen={moveThread(props.onReopen)}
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
                onRestoreFocus={() => {
                    if (closeButton.current) moveFocus(closeButton.current)
                }}
            />
        </View>
    )
}

/** The title and the chips take about 100 dp, and a field with its buttons 130. */
const LOW_HEIGHT = 240

/**
 * The keyboard leaves so little of a phone on its side that the title and the chips would take all of it, and the user
 * would not see the field. They come back when the keyboard closes.
 */
function useIsLow() {
    const hasKeyboard = useHasKeyboard()
    const [height, setHeight] = useState(LOW_HEIGHT)
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => setHeight(layout.height)
    return { isLow: hasKeyboard && height < LOW_HEIGHT, onLayout }
}

/**
 * On iOS from the start of the move, as in `useKeyboardCover`: the drawer gets its new height then, and
 * `Keyboard.isVisible()` is still false.
 */
function useHasKeyboard() {
    const [hasKeyboard, setHasKeyboard] = useState(
        () => Platform.OS !== 'web' && Keyboard.isVisible()
    )
    useEffect(() => {
        if (Platform.OS === 'web') return
        const isIos = Platform.OS === 'ios'
        const subscriptions = [
            Keyboard.addListener(isIos ? 'keyboardWillShow' : 'keyboardDidShow', () =>
                setHasKeyboard(true)
            ),
            Keyboard.addListener(isIos ? 'keyboardWillHide' : 'keyboardDidHide', () =>
                setHasKeyboard(false)
            ),
        ]
        return () => {
            for (const subscription of subscriptions) subscription.remove()
        }
    }, [])
    return hasKeyboard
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
    /** After a failure nobody knows the counts. */
    isVisible: boolean
    activeRef: Ref<ViewInstance>
    groups: readonly CommentDrawerGroup[]
    keptIn: KeptIn
    filter: CommentFilter
    onChange: (filter: CommentFilter) => void
}

function Chips({ isVisible, activeRef, groups, keptIn, filter, onChange }: ChipsProps) {
    if (!isVisible) return null
    const counts = countThreads(groups, keptIn)
    // Most documents have no orphan, and the word means nothing to most users
    const shown = CHIPS.filter(
        chip => chip.filter !== 'orphaned' || counts.orphaned > 0 || filter === 'orphaned'
    )
    const chips = shown.map(chip => (
        <Chip
            key={chip.filter}
            ref={chip.filter === filter ? activeRef : undefined}
            text={`${chip.label} ${counts[chip.filter]}`}
            isOn={chip.filter === filter}
            onPress={() => onChange(chip.filter)}
        />
    ))
    return <View className="flex-row flex-wrap gap-2 pb-2 pt-1">{chips}</View>
}

interface ChipProps {
    ref: Ref<ViewInstance> | undefined
    text: string
    isOn: boolean
    onPress: () => void
}

function Chip({ ref, text, isOn, onPress }: ChipProps) {
    const minHeight = useTouchTarget() || 'min-h-8'
    const [box, color] = isOn
        ? ['border-primary bg-primary', 'text-primary-foreground']
        : ['border-border bg-background', 'text-foreground']
    return (
        <Pressable
            ref={ref}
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
    filter: CommentFilter
    keptIn: KeptIn
    onAskDelete: (row: CommentRow) => void
    onFieldClosed: OnFieldClosed
}

function emptyText(groups: readonly CommentDrawerGroup[], filter: CommentFilter): string {
    const isEmpty = groups.every(({ threads }) => threads.length === 0)
    if (isEmpty) return 'No comments yet'
    return CHIPS.find(chip => chip.filter === filter)?.none ?? ''
}

/** Only the rows on the screen are in the page: a document can have hundreds of comments. */
function CommentList(allProps: CommentListProps) {
    const { isLoading, isError, onRetry, groups, keptIn, focusedThreadId, ...props } = allProps
    const { filter } = props
    const rows = drawerRows(groups, filter, keptIn)
    const { list, onLoad } = useScrollToThread(rows, focusedThreadId)
    const hasList = !isLoading && !isError && rows.length > 0
    const reveal = useListReveal(
        offset => void list.current?.scrollToOffset({ offset, animated: true }),
        hasList ? filter : null
    )
    if (isLoading || isError)
        return (
            <LoadingOrFailure
                testID="comments-failure"
                text="The comments did not load."
                isError={isError}
                onRetry={onRetry}
            />
        )
    if (rows.length === 0) return <EmptyState message={emptyText(groups, filter)} />
    return (
        // Never 0 high: the keyboard comes before the title and the chips go, and on Android a field in a list with no
        // height loses the focus.
        <View ref={reveal.hostRef} onLayout={reveal.onHostLayout} className="min-h-12 flex-1">
            <CaretScrollContext.Provider value={reveal.scroll}>
                <FlashList<DrawerRow>
                    // A list that stays keeps the place of the other chip
                    key={filter}
                    ref={list}
                    data={rows}
                    keyExtractor={({ key }) => key}
                    getItemType={({ kind }) => kind}
                    // The key: a row that comes into view takes the place of another one, and must not take its state
                    renderItem={({ item }) => (
                        <Row
                            key={item.key}
                            row={item}
                            focusedThreadId={focusedThreadId}
                            {...props}
                        />
                    )}
                    onLoad={onLoad}
                    // At the right, the list would cut the focus ring of a field
                    contentContainerStyle={{ paddingBottom: 24, paddingRight: 4 }}
                    // Else the list scrolls when a comment of another person comes in
                    maintainVisibleContentPosition={{ disabled: true }}
                    keyboardShouldPersistTaps="handled"
                    onScroll={reveal.onScroll}
                    scrollEventThrottle={16}
                />
            </CaretScrollContext.Provider>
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

interface RowProps
    extends Omit<CommentListProps, 'isLoading' | 'isError' | 'onRetry' | 'groups' | 'keptIn'> {
    row: DrawerRow
}

function Row(rowProps: RowProps) {
    const { row, focusedThreadId, currentUserId, isReadOnly = false, ...rest } = rowProps
    const { documentId, filter, onFieldClosed, ...actions } = rest
    const place = { document: documentId, filter }
    if (row.kind === 'group') return <GroupHeader group={row.group} onJump={actions.onJump} />
    if (row.kind === 'footer')
        return (
            <ThreadFooter
                row={row}
                isFocused={row.thread.root.id === focusedThreadId}
                isReadOnly={isReadOnly}
                actions={actions}
                place={place}
                onFieldClosed={onFieldClosed}
            />
        )
    return (
        <CommentItem
            row={row}
            isOwn={isOwn(row.comment, currentUserId) && !isReadOnly}
            isFocused={row.threadId === focusedThreadId}
            onEdit={actions.onEdit}
            onAskDelete={actions.onAskDelete}
            place={place}
            onFieldClosed={onFieldClosed}
        />
    )
}

const isOwn = ({ author }: BaseCommentRow, userId: string | null) =>
    userId !== null && author === userId
