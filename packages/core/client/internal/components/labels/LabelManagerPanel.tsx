import { FlashList, type FlashListRef } from '@shopify/flash-list'
import {
    LabelDot,
    LabelFormDialog,
} from '@tinycld/core/client/internal/components/labels/LabelFormDialog'
import { rowInPlaceOf } from '@tinycld/core/client/internal/components/labels/row-in-place'
import {
    isFocusLeftOn,
    useFocusTarget,
} from '@tinycld/core/client/internal/components/labels/use-focus-target'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    ListColumn,
    ListMessage,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    type OpenedDialog,
    useDialogs,
} from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useLabelMutations } from '@tinycld/core/client/lib/labels/use-label-mutations'
import {
    type Label,
    useCanManageLabel,
    useLabels,
} from '@tinycld/core/client/lib/labels/use-labels'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Pencil, Plus, Trash2 } from 'lucide-react-native'
import {
    memo,
    type ReactElement,
    type Ref,
    type RefObject,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react'
import { Text, View, type ViewInstance } from 'react-native'

interface LabelManagerPanelProps {
    /** As high as its labels, up to the height of the box around it. Else it fills that box. */
    fitsLabels?: boolean
}

/**
 * The labels of the signed-in user, with the dialogs that make and change them. It is a virtual list, which scrolls
 * itself: put it in no scroll view.
 */
export function LabelManagerPanel({ fitsLabels = false }: LabelManagerPanelProps) {
    const { isReady, isGuest } = useCurrentRole()
    if (!isReady) return null
    // The rules give a guest no label, so a guest would see an empty list and a button that always fails
    if (isGuest) return <ListMessage text="A guest cannot use labels." />
    return <LabelManager fitsLabels={fitsLabels} />
}

type DialogKind = 'create' | 'edit' | 'delete'

/** Before the list knows its height. A virtual list with no height shows no row. */
const FIRST_HEIGHT = 240

function LabelManager({ fitsLabels }: { fitsLabels: boolean }) {
    const { labels, labelMap, isReady, isError } = useLabels()
    const canManage = useCanManageLabel()
    const { dialog, open, close } = useDialogs<DialogKind, Label>('create')
    const [height, setHeight] = useState(FIRST_HEIGHT)
    const list = useRef<FlashListRef<Label>>(null)
    const newButton = useRef<ViewInstance>(null)
    const { opener, openNew, openRow, noteCreated, focusRow } = useOpener({
        list,
        dialog,
        open,
        rows: labels.filter(canManage),
        elseButton: newButton,
    })

    return (
        <View
            role="region"
            accessibilityLabel="Labels"
            className={fitsLabels ? 'shrink' : 'flex-1'}
            style={fitsLabels ? { height } : undefined}
        >
            <LabelList
                ref={list}
                labels={isReady && !isError ? labels : NO_LABELS}
                canManage={canManage}
                header={<NewLabelButton ref={newButton} onPress={openNew} />}
                empty={<NoRows isReady={isReady} isError={isError} />}
                onOpen={openRow}
                opener={opener}
                onHeight={setHeight}
            />
            <LabelDialog
                key={dialog.id}
                dialog={dialog}
                stored={labelMap.get(dialog.row?.id ?? '')}
                onClose={close}
                onCreated={noteCreated}
                focusRow={focusRow}
            />
        </View>
    )
}

const NO_LABELS: Label[] = []

interface OpenerOptions {
    list: RefObject<FlashListRef<Label> | null>
    dialog: OpenedDialog<DialogKind, Label>
    open: (kind: DialogKind, label?: Label) => void
    /** The rows that have buttons. */
    rows: Label[]
    /** Gets the focus when there is no row for it. */
    elseButton: RefObject<ViewInstance | null>
}

/** The row that the last dialog is about, and the focus after that dialog. */
function useOpener({ list, dialog, open, rows, elseButton }: OpenerOptions) {
    const button = useFocusTarget()
    const { forget } = button
    const focusElse = () => {
        if (elseButton.current) moveFocus(elseButton.current)
    }
    const idsAtOpen = useRef<string[]>([])
    /** The label that the dialog made. */
    const createdId = useRef<string>(undefined)
    /** The row that gets the focus as soon as the list has it. */
    const awaitedId = useRef<string>(undefined)
    /** The row that took the place of the opener, or the new one. */
    const [successor, setSuccessor] = useState<string>()
    const opener: Opener = {
        id: successor ?? dialog.row?.id,
        kind: dialog.kind === 'create' ? 'edit' : dialog.kind,
        button: button.ref,
    }
    // Always the same function, for the `memo` of the rows
    const openRow = useCallback(
        (kind: DialogKind, label?: Label) => {
            idsAtOpen.current = (list.current?.props.data ?? []).map(({ id }) => id)
            createdId.current = undefined
            awaitedId.current = undefined
            forget()
            setSuccessor(undefined)
            open(kind, label)
        },
        [list, open, forget]
    )
    const focusId = (id: string) => {
        setSuccessor(id)
        if (!button.focus()) showRow(list.current, id)
    }
    const focusAwaited = () => {
        const id = awaitedId.current
        if (id === undefined || !rows.some(row => row.id === id)) return false
        awaitedId.current = undefined
        focusId(id)
        return true
    }
    // The live query can bring the row of a new label after the end of the dialog. The person can be at another place then
    useEffect(() => {
        if (awaitedId.current === undefined) return
        if (isFocusLeftOn(elseButton.current)) focusAwaited()
        else awaitedId.current = undefined
    })
    const focusCreated = () => {
        awaitedId.current = createdId.current
        if (!focusAwaited()) focusElse()
    }
    // A delete takes the row away, with the button that opened the dialog. A refusal brings a new row and button. A new
    // name can move the row to a part of the list that is not in the page
    const focusRow = () => {
        if (dialog.row === undefined) return focusCreated()
        const ids = rows.map(({ id }) => id)
        const id = rowInPlaceOf(dialog.row.id, idsAtOpen.current, ids)
        if (id === undefined) return focusElse()
        focusId(id)
    }
    const noteCreated = (id: string) => {
        createdId.current = id
    }
    return { opener, openNew: () => openRow('create'), openRow, noteCreated, focusRow }
}

/** Scrolls only when the row is not on the screen: the next row after a delete stays where it is. */
function showRow(list: FlashListRef<Label> | null, rowId: string) {
    const index = list?.props.data?.findIndex(({ id }) => id === rowId) ?? -1
    if (list === null || index === -1) return
    const { startIndex, endIndex } = list.computeVisibleIndices()
    const isOnScreen = index >= startIndex && index <= endIndex
    if (!isOnScreen) void list.scrollToIndex({ index, viewPosition: 0.5 })
}

function NewLabelButton({ ref, onPress }: { ref: Ref<ViewInstance>; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    return (
        <View className="pb-3">
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={ref as unknown as Ref<never>}
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={onPress}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New label</ButtonText>
            </Button>
        </View>
    )
}

function NoRows({ isReady, isError }: { isReady: boolean; isError: boolean }) {
    if (isError) return <ListMessage text="The labels did not load." />
    if (!isReady) return null
    return <ListMessage text="No labels yet" />
}

interface LabelDialogProps {
    dialog: OpenedDialog<DialogKind, Label>
    /** The row of the dialog as it is now. Undefined when it is gone. */
    stored: Label | undefined
    onClose: () => void
    /** Gets the id of a new label, before `onClose`. */
    onCreated: (id: string) => void
    /** Moves the focus to the button of the row that the dialog was about, or of the row in its place. */
    focusRow: () => void
}

function LabelDialog({ dialog, stored, onClose, onCreated, focusRow }: LabelDialogProps) {
    const { isOpen, kind, row: label } = dialog
    if (label === undefined) {
        return (
            <LabelFormDialog
                title="New label"
                isOpen={isOpen}
                onClose={onClose}
                onCreated={onCreated}
                onRestoreFocus={focusRow}
            />
        )
    }
    const props = { isOpen, label, onClose, onRestoreFocus: focusRow }
    if (kind === 'delete') return <DeleteLabelDialog {...props} />
    return <LabelFormDialog title="Edit label" labelId={label.id} stored={stored} {...props} />
}

/** The button of a row that opened the last dialog, or the same one of the row in its place. */
interface Opener {
    id: string | undefined
    kind: DialogKind
    /** Gets the button, while its row is in the page. */
    button: Ref<ViewInstance>
}

interface LabelListProps {
    ref: Ref<FlashListRef<Label>>
    labels: Label[]
    canManage: (label: Label) => boolean
    /** What is above the rows. It scrolls with them. */
    header: ReactElement
    /** In place of the rows, when there are none. */
    empty: ReactElement
    onOpen: (kind: DialogKind, label: Label) => void
    opener: Opener
    /** Gets the height of all rows with the header, at each change. */
    onHeight: (height: number) => void
}

/** Only the rows on the screen are in the page: an organization can have hundreds of labels. */
function LabelList(props: LabelListProps) {
    const { ref, labels, canManage, header, empty, onOpen, opener, onHeight } = props
    const [isAtTop, setIsAtTop] = useState(true)
    const last = labels.length - 1
    return (
        <FlashList<Label>
            ref={ref}
            data={labels}
            keyExtractor={({ id }) => id}
            renderItem={({ item, index }) => (
                <ListColumn>
                    <LabelRow
                        // Else the list gives the row to another label, and a button that has the focus changes its label
                        key={item.id}
                        label={item}
                        isFirst={index === 0}
                        isLast={index === last}
                        canManage={canManage(item)}
                        onOpen={onOpen}
                        openerKind={item.id === opener.id ? opener.kind : undefined}
                        openerButton={opener.button}
                    />
                </ListColumn>
            )}
            ListHeaderComponent={<ListColumn>{header}</ListColumn>}
            ListEmptyComponent={empty}
            onContentSizeChange={(_width, height) => onHeight(height)}
            onScroll={({ nativeEvent }) => setIsAtTop(nativeEvent.contentOffset.y <= 0)}
            contentContainerStyle={{ padding: 16 }}
            // A label of another person that comes in above must not move the rows under the finger. At the top, that would
            // scroll the header away
            maintainVisibleContentPosition={{ disabled: isAtTop }}
        />
    )
}

interface LabelRowProps {
    label: Label
    isFirst: boolean
    isLast: boolean
    canManage: boolean
    onOpen: (kind: DialogKind, label: Label) => void
    /** The dialog that this row opened last. */
    openerKind: DialogKind | undefined
    openerButton: Ref<ViewInstance>
}

// `memo`: the list renders each row on the screen again when a dialog opens
const LabelRow = memo(function LabelRow(props: LabelRowProps) {
    const { label, isFirst, isLast, canManage, onOpen, openerKind, openerButton } = props
    const { name, color, user } = label
    const top = isFirst ? 'rounded-t-xl' : ''
    const bottom = isLast ? 'rounded-b-xl border-b' : ''
    return (
        <View
            testID={`label-row-${name}`}
            className={`min-h-12 flex-row items-center gap-3 border-x border-t border-border bg-surface px-4 py-1 ${top} ${bottom}`}
        >
            <LabelDot color={color} />
            <Text className="min-w-0 flex-1 py-1.5 text-base text-foreground">{name}</Text>
            <SharedMark isVisible={user === null} />
            <RowActions
                isVisible={canManage}
                name={name}
                onEdit={() => onOpen('edit', label)}
                onDelete={() => onOpen('delete', label)}
                editButton={openerKind === 'edit' ? openerButton : undefined}
                deleteButton={openerKind === 'delete' ? openerButton : undefined}
            />
        </View>
    )
})

function SharedMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Shared</Text>
}

interface RowActionsProps {
    isVisible: boolean
    name: string
    onEdit: () => void
    onDelete: () => void
    editButton: Ref<ViewInstance> | undefined
    deleteButton: Ref<ViewInstance> | undefined
}

function RowActions(props: RowActionsProps) {
    const { isVisible, name, onEdit, onDelete, editButton, deleteButton } = props
    if (!isVisible) return null
    return (
        <View className="-mr-2 flex-row">
            <RowAction
                ref={editButton}
                label={`Edit label ${name}`}
                icon={Pencil}
                onPress={onEdit}
            />
            <RowAction
                ref={deleteButton}
                label={`Delete label ${name}`}
                icon={Trash2}
                onPress={onDelete}
            />
        </View>
    )
}

interface DeleteLabelDialogProps {
    isOpen: boolean
    label: Label
    onClose: () => void
    onRestoreFocus: () => void
}

function DeleteLabelDialog({ isOpen, label, onClose, onRestoreFocus }: DeleteLabelDialogProps) {
    const { deleteLabel } = useLabelMutations()
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={onClose}
            // Also after a failure, which shows a message of its own: a label in use stays in use
            onConfirm={() => deleteLabel.mutate(label.id, { onSettled: onClose })}
            title="Delete label"
            message={deleteMessage(label)}
            confirmLabel="Delete"
            isDestructive
            isSubmitting={deleteLabel.isPending}
            onRestoreFocus={onRestoreFocus}
        />
    )
}

const deleteMessage = ({ name, user }: Label) =>
    user === null
        ? `Delete “${name}”? It goes away from the items of all users.`
        : `Delete “${name}”? It goes away from all your items.`
