import {
    LabelDot,
    LabelFormDialog,
} from '@tinycld/core/client/internal/components/labels/LabelFormDialog'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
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
import { memo, type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

/** The labels of the signed-in user, with the dialogs that make and change them. It brings no scroll view. */
export function LabelManagerPanel() {
    const { isReady, isGuest } = useCurrentRole()
    if (!isReady) return null
    // The rules give a guest no label, so a guest would see an empty list and a button that always fails
    if (isGuest) return <ListMessage text="A guest cannot use labels." />
    return <LabelManager />
}

type DialogKind = 'create' | 'edit' | 'delete'

function LabelManager() {
    const { labels, isReady, isError } = useLabels()
    const { dialog, open, close } = useDialogs<DialogKind, Label>('create')
    const touchTarget = useTouchTarget()
    const newButton = useRef<ViewInstance>(null)
    const deleteButton = useRef<ViewInstance>(null)
    // The delete takes the row away, with the button that opened the dialog. A refusal brings a new row and button
    const focusAfterDelete = () => (deleteButton.current ?? newButton.current)?.focus()

    return (
        <View className="gap-3">
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={newButton as unknown as Ref<never>}
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={() => open('create')}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New label</ButtonText>
            </Button>
            <LabelList
                labels={labels}
                isReady={isReady}
                isError={isError}
                onOpen={open}
                deleteButton={deleteButton}
                deletedId={dialog.row?.id}
            />
            <LabelDialog
                key={dialog.id}
                dialog={dialog}
                onClose={close}
                focusAfterDelete={focusAfterDelete}
            />
        </View>
    )
}

interface LabelDialogProps {
    dialog: OpenedDialog<DialogKind, Label>
    onClose: () => void
    focusAfterDelete: () => void
}

function LabelDialog({ dialog, onClose, focusAfterDelete }: LabelDialogProps) {
    const { isOpen, kind, row: label } = dialog
    if (kind === 'delete' && label) {
        return (
            <DeleteLabelDialog
                isOpen={isOpen}
                label={label}
                onClose={onClose}
                onRestoreFocus={focusAfterDelete}
            />
        )
    }
    const title = kind === 'edit' ? 'Edit label' : 'New label'
    return <LabelFormDialog title={title} isOpen={isOpen} label={label} onClose={onClose} />
}

interface LabelListProps {
    labels: Label[]
    isReady: boolean
    isError: boolean
    onOpen: (kind: DialogKind, label: Label) => void
    /** Gets the delete button of the row `deletedId`, while that row is there. */
    deleteButton: Ref<ViewInstance>
    deletedId: string | undefined
}

function LabelList(props: LabelListProps) {
    const { labels, isReady, isError, onOpen, deleteButton, deletedId } = props
    const canManage = useCanManageLabel()
    if (isError) return <ListMessage text="The labels did not load." />
    if (!isReady) return null
    if (labels.length === 0) return <ListMessage text="No labels yet" />
    const rows = labels.map((label, index) => (
        <LabelRow
            key={label.id}
            label={label}
            isFirst={index === 0}
            canManage={canManage(label)}
            onOpen={onOpen}
            deleteButton={label.id === deletedId ? deleteButton : undefined}
        />
    ))
    return (
        <View className="overflow-hidden rounded-xl border border-border bg-surface">{rows}</View>
    )
}

interface LabelRowProps extends Pick<LabelListProps, 'onOpen'> {
    label: Label
    isFirst: boolean
    canManage: boolean
    deleteButton: Ref<ViewInstance> | undefined
}

// `memo`: a dialog that opens must not render hundreds of rows again
const LabelRow = memo(function LabelRow(props: LabelRowProps) {
    const { label, isFirst, canManage, onOpen, deleteButton } = props
    const { name, color, user } = label
    return (
        <View
            testID={`label-row-${name}`}
            className={`min-h-12 flex-row items-center gap-3 px-4 py-1 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <LabelDot color={color} />
            <Text className="min-w-0 flex-1 py-1.5 text-base text-foreground">{name}</Text>
            <SharedMark isVisible={user === null} />
            <RowActions
                isVisible={canManage}
                name={name}
                onEdit={() => onOpen('edit', label)}
                onDelete={() => onOpen('delete', label)}
                deleteButton={deleteButton}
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
    deleteButton?: Ref<ViewInstance>
}

function RowActions({ isVisible, name, onEdit, onDelete, deleteButton }: RowActionsProps) {
    if (!isVisible) return null
    return (
        <View className="-mr-2 flex-row">
            <RowAction label={`Edit label ${name}`} icon={Pencil} onPress={onEdit} />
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
