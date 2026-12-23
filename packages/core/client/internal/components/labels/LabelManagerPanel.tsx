import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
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

interface OpenedDialog {
    /** Another one for each open. */
    id: number
    isOpen: boolean
    kind: 'create' | 'edit' | 'delete'
    label?: Label
}

function useDialogs() {
    // All but `isOpen` stays after the close: on a phone, the dialog still shows it while it slides out
    const [dialog, setDialog] = useState<OpenedDialog>({ id: 0, isOpen: false, kind: 'create' })
    const open = (kind: OpenedDialog['kind'], label?: Label) =>
        setDialog(({ id }) => ({ id: id + 1, isOpen: true, kind, label }))
    // The answer to a slow delete can come when the user closed its dialog and opened another one
    const close = () =>
        setDialog(current => (current.id === dialog.id ? { ...current, isOpen: false } : current))
    return { dialog, open, close }
}

function LabelManager() {
    const { labels, isReady, isError } = useLabels()
    const { dialog, open, close } = useDialogs()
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
                className="self-start"
                onPress={() => open('create')}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New label</ButtonText>
            </Button>
            <LabelList
                labels={labels}
                isReady={isReady}
                isError={isError}
                onEdit={label => open('edit', label)}
                onDelete={label => open('delete', label)}
                deleteButton={deleteButton}
                deletedId={dialog.label?.id}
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
    dialog: OpenedDialog
    onClose: () => void
    focusAfterDelete: () => void
}

function LabelDialog({ dialog, onClose, focusAfterDelete }: LabelDialogProps) {
    const { isOpen, kind, label } = dialog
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
    onEdit: (label: Label) => void
    onDelete: (label: Label) => void
    /** Gets the delete button of the row `deletedId`, while that row is there. */
    deleteButton: Ref<ViewInstance>
    deletedId: string | undefined
}

function LabelList(props: LabelListProps) {
    const { labels, isReady, isError, onEdit, onDelete, deleteButton, deletedId } = props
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
            deleteButton={label.id === deletedId ? deleteButton : undefined}
        />
    ))
    return (
        <View className="overflow-hidden rounded-xl border border-border bg-surface">{rows}</View>
    )
}

interface LabelRowProps extends Omit<RowActionsProps, 'isVisible' | 'name'> {
    label: Label
    isFirst: boolean
    canManage: boolean
}

function LabelRow({ label, isFirst, canManage, ...actions }: LabelRowProps) {
    const { name, color, user } = label
    return (
        <View
            testID={`label-row-${name}`}
            className={`min-h-12 flex-row items-center gap-3 px-4 py-1 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <LabelDot color={color} />
            <Text className="min-w-0 flex-1 py-1.5 text-base text-foreground">{name}</Text>
            <SharedMark isVisible={user === null} />
            <RowActions isVisible={canManage} name={name} {...actions} />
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

interface RowActionProps {
    ref?: Ref<ViewInstance>
    label: string
    icon: LucideIcon
    onPress: () => void
}

function RowAction({ ref, label, icon: Icon, onPress }: RowActionProps) {
    const color = useThemeColor('muted-foreground')
    // 44 px for a finger. `hitSlop` has no effect in a browser
    const padding = useBreakpoint() === 'mobile' ? 'p-3.5' : 'p-2.5'
    return (
        <Pressable
            ref={ref}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            hitSlop={{ top: 4, bottom: 4 }}
            className={`rounded-md ${padding} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Icon size={16} color={color} />
        </Pressable>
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

function Message({ text }: { text: string }) {
    return <Text className="py-6 text-center text-base text-muted-foreground">{text}</Text>
}
