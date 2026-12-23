import {
    LabelDot,
    LabelFormDialog,
} from '@tinycld/core/client/internal/components/labels/LabelFormDialog'
import { useLabelMutations } from '@tinycld/core/client/lib/labels/use-label-mutations'
import {
    type Label,
    useCanManageLabel,
    useLabels,
} from '@tinycld/core/client/lib/labels/use-labels'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { type LucideIcon, Pencil, Plus, Trash2 } from 'lucide-react-native'
import { type Ref, useRef, useState } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'

/** The labels of the signed-in user, with the dialogs that make and change them. It brings no scroll view. */
export function LabelManagerPanel() {
    const { isReady, isGuest } = useCurrentRole()
    if (!isReady) return null
    // The rules give a guest no label, so a guest would see an empty list and a button that always fails
    if (isGuest) return <Message text="A guest cannot use labels." />
    return <LabelManager />
}

type DialogKind = 'create' | 'edit' | 'delete'

function LabelManager() {
    const { labels, isReady, isError } = useLabels()
    const [openDialog, setOpenDialog] = useState<DialogKind | null>(null)
    // It stays after the close: on a phone, the dialog still shows it while it slides out
    const [target, setTarget] = useState<Label>()
    const newButton = useRef<ViewInstance>(null)
    const close = () => setOpenDialog(null)
    const openFor = (kind: DialogKind) => (label: Label) => {
        setTarget(label)
        setOpenDialog(kind)
    }

    return (
        <View className="gap-3">
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={newButton as unknown as Ref<never>}
                size="sm"
                className="self-start"
                onPress={() => setOpenDialog('create')}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New label</ButtonText>
            </Button>
            <LabelList
                labels={labels}
                isReady={isReady}
                isError={isError}
                onEdit={openFor('edit')}
                onDelete={openFor('delete')}
            />
            <LabelFormDialog title="New label" isOpen={openDialog === 'create'} onClose={close} />
            <LabelFormDialog
                title="Edit label"
                isOpen={openDialog === 'edit'}
                label={target}
                onClose={close}
            />
            <DeleteLabelDialog
                isOpen={openDialog === 'delete'}
                label={target}
                labels={labels}
                onClose={close}
                focusAfterDelete={() => newButton.current?.focus()}
            />
        </View>
    )
}

interface LabelListProps {
    labels: Label[]
    isReady: boolean
    isError: boolean
    onEdit: (label: Label) => void
    onDelete: (label: Label) => void
}

function LabelList({ labels, isReady, isError, onEdit, onDelete }: LabelListProps) {
    const canManage = useCanManageLabel()
    if (isError) return <Message text="The labels did not load." />
    if (!isReady) return null
    if (labels.length === 0) return <Message text="No labels yet" />
    const rows = labels.map((label, index) => (
        <LabelRow
            key={label.id}
            label={label}
            isFirst={index === 0}
            canManage={canManage(label)}
            onEdit={() => onEdit(label)}
            onDelete={() => onDelete(label)}
        />
    ))
    return (
        <View className="overflow-hidden rounded-xl border border-border bg-surface">{rows}</View>
    )
}

interface LabelRowProps {
    label: Label
    isFirst: boolean
    canManage: boolean
    onEdit: () => void
    onDelete: () => void
}

function LabelRow({ label, isFirst, canManage, onEdit, onDelete }: LabelRowProps) {
    const { name, color, user } = label
    return (
        <View
            testID={`label-row-${name}`}
            className={`min-h-12 flex-row items-center gap-3 px-4 py-2 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <LabelDot color={color} />
            <Text className="min-w-0 flex-1 text-base text-foreground">{name}</Text>
            <SharedMark isVisible={user === null} />
            <RowActions isVisible={canManage} name={name} onEdit={onEdit} onDelete={onDelete} />
        </View>
    )
}

function SharedMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Shared</Text>
}

interface RowActionsProps {
    isVisible: boolean
    name: string
    onEdit: () => void
    onDelete: () => void
}

function RowActions({ isVisible, name, onEdit, onDelete }: RowActionsProps) {
    if (!isVisible) return null
    return (
        <View className="-mr-2 flex-row">
            <RowAction label={`Edit label ${name}`} icon={Pencil} onPress={onEdit} />
            <RowAction label={`Delete label ${name}`} icon={Trash2} onPress={onDelete} />
        </View>
    )
}

interface RowActionProps {
    label: string
    icon: LucideIcon
    onPress: () => void
}

function RowAction({ label, icon: Icon, onPress }: RowActionProps) {
    const color = useThemeColor('muted-foreground')
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            hitSlop={{ top: 6, bottom: 6 }}
            className="rounded-md p-2.5 hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <Icon size={16} color={color} />
        </Pressable>
    )
}

interface DeleteLabelDialogProps {
    isOpen: boolean
    label: Label | undefined
    labels: Label[]
    onClose: () => void
    focusAfterDelete: () => void
}

function DeleteLabelDialog({
    isOpen,
    label,
    labels,
    onClose,
    focusAfterDelete,
}: DeleteLabelDialogProps) {
    const { deleteLabel } = useLabelMutations()
    // The row goes away before the dialog, and the button that opened the dialog with it
    const isRowGone = label !== undefined && !labels.some(({ id }) => id === label.id)
    // Also after a failure, which shows a message of its own: a label in use stays in use
    const confirm = () => label && deleteLabel.mutate(label.id, { onSettled: onClose })
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={onClose}
            onConfirm={confirm}
            title="Delete label"
            message={label && deleteMessage(label)}
            confirmLabel="Delete"
            isDestructive
            isSubmitting={deleteLabel.isPending}
            onRestoreFocus={isRowGone ? focusAfterDelete : undefined}
        />
    )
}

const deleteMessage = ({ name, user }: Label) =>
    user === null
        ? `Delete “${name}”? It goes away from the items of all users.`
        : `Delete “${name}”? It goes away from all your items.`

function Message({ text }: { text: string }) {
    return <Text className="py-6 text-center text-base text-muted-foreground">{text}</Text>
}
