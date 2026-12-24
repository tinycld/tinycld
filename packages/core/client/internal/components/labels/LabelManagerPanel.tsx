import { FlashList, type FlashListRef } from '@shopify/flash-list'
import {
    LabelDot,
    LabelFormDialog,
} from '@tinycld/core/client/internal/components/labels/LabelFormDialog'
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
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Pencil, Plus, Trash2 } from 'lucide-react-native'
import { memo, type ReactElement, type Ref, useCallback, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

interface LabelManagerPanelProps {
    /** Gets the height of all rows with the button above them, at each change. */
    onHeight?: (height: number) => void
}

/**
 * The labels of the signed-in user, with the dialogs that make and change them. It is a virtual list, which scrolls
 * itself: put it in a box that has a height, and not in a scroll view.
 */
export function LabelManagerPanel({ onHeight }: LabelManagerPanelProps) {
    const { isReady, isGuest } = useCurrentRole()
    if (!isReady) return null
    // The rules give a guest no label, so a guest would see an empty list and a button that always fails
    if (isGuest) return <ListMessage text="A guest cannot use labels." />
    return <LabelManager onHeight={onHeight} />
}

type DialogKind = 'create' | 'edit' | 'delete'

function LabelManager({ onHeight }: LabelManagerPanelProps) {
    const { labels, isReady, isError } = useLabels()
    const { dialog, open, close } = useDialogs<DialogKind, Label>('create')
    const list = useRef<FlashListRef<Label>>(null)
    const newButton = useRef<ViewInstance>(null)
    const openerButton = useFocusTarget()
    const opener: Opener = { id: dialog.row?.id, kind: dialog.kind, button: openerButton.ref }
    // A delete takes the row away, with the button that opened the dialog. A refusal brings a new row and button. A new
    // name can move the row to a part of the list that is not in the page
    const focusRow = () => {
        const index = labels.findIndex(({ id }) => id === opener.id)
        if (index === -1) return newButton.current?.focus()
        if (!openerButton.focus()) void list.current?.scrollToIndex({ index, viewPosition: 0.5 })
    }

    return (
        <View className="flex-1">
            <LabelList
                ref={list}
                labels={isReady && !isError ? labels : NO_LABELS}
                header={<NewLabelButton ref={newButton} onPress={() => open('create')} />}
                empty={<NoRows isReady={isReady} isError={isError} />}
                onOpen={open}
                opener={opener}
                onHeight={onHeight}
            />
            <LabelDialog key={dialog.id} dialog={dialog} onClose={close} focusRow={focusRow} />
        </View>
    )
}

const NO_LABELS: Label[] = []

/**
 * A button of a row that can be out of the page. `focus` gives false when it is: the button then gets the focus when it
 * comes in, which can be after the end of `scrollToIndex`.
 */
function useFocusTarget() {
    const button = useRef<ViewInstance>(null)
    const isAwaited = useRef(false)
    const ref = useCallback((instance: ViewInstance | null) => {
        button.current = instance
        if (instance === null || !isAwaited.current) return
        isAwaited.current = false
        instance.focus()
    }, [])
    const focus = () => {
        isAwaited.current = button.current === null
        button.current?.focus()
        return !isAwaited.current
    }
    return { ref, focus }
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
    onClose: () => void
    /** Moves the focus to the button of the row that opened the dialog. */
    focusRow: () => void
}

function LabelDialog({ dialog, onClose, focusRow }: LabelDialogProps) {
    const { isOpen, kind, row: label } = dialog
    if (label === undefined) {
        return <LabelFormDialog title="New label" isOpen={isOpen} onClose={onClose} />
    }
    const props = { isOpen, label, onClose, onRestoreFocus: focusRow }
    if (kind === 'delete') return <DeleteLabelDialog {...props} />
    return <LabelFormDialog title="Edit label" {...props} />
}

/** The button of a row that opened the last dialog. */
interface Opener {
    id: string | undefined
    kind: DialogKind
    /** Gets the button, while its row is in the page. */
    button: Ref<ViewInstance>
}

interface LabelListProps {
    ref: Ref<FlashListRef<Label>>
    labels: Label[]
    /** What is above the rows. It scrolls with them. */
    header: ReactElement
    /** In place of the rows, when there are none. */
    empty: ReactElement
    onOpen: (kind: DialogKind, label: Label) => void
    opener: Opener
    onHeight: LabelManagerPanelProps['onHeight']
}

/** Only the rows on the screen are in the page: an organization can have hundreds of labels. */
function LabelList(props: LabelListProps) {
    const { ref, labels, header, empty, onOpen, opener, onHeight } = props
    const canManage = useCanManageLabel()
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
            onContentSizeChange={(_width, height) => onHeight?.(height)}
            contentContainerStyle={{ padding: 16 }}
            // Else the list scrolls when a label comes in above the first row on the screen
            maintainVisibleContentPosition={{ disabled: true }}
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
