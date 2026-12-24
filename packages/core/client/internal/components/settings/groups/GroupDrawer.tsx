import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { GroupFormDialog } from '@tinycld/core/client/internal/components/settings/groups/GroupFormDialog'
import {
    GroupMembers,
    nameOfMember,
    type Removal,
} from '@tinycld/core/client/internal/components/settings/groups/GroupMembers'
import {
    type Group,
    type GroupMember,
    useGroupMutations,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import {
    type OpenedDialog,
    useDialogs,
} from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import {
    Drawer,
    DrawerBackdrop,
    DrawerCloseButton,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { Pencil, Trash2, X } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { Text, type TextInputInstance, type ViewInstance } from 'react-native'

interface GroupDrawerProps {
    /** The drawer is open while there is a group. */
    group: Group | undefined
    onClose: () => void
    onRestoreFocus: () => void
}

export function GroupDrawer({ group, onClose, onRestoreFocus }: GroupDrawerProps) {
    // Here and not in the content: the answer comes when the drawer is closed
    const { deleteGroup } = useGroupMutations()
    const onDelete = (groupId: string) => {
        deleteGroup.mutate(groupId)
        onClose()
    }
    return (
        <Drawer
            isOpen={group !== undefined}
            onClose={onClose}
            anchor="right"
            onRestoreFocus={onRestoreFocus}
        >
            <DrawerBackdrop />
            <OpenedGroup
                key={group?.id}
                group={group}
                onDelete={onDelete}
                focusAfterDelete={onRestoreFocus}
            />
        </Drawer>
    )
}

type DialogKind = 'edit' | 'remove' | 'delete'

interface OpenedGroupProps {
    group: Group | undefined
    onDelete: (groupId: string) => void
    focusAfterDelete: () => void
}

function OpenedGroup({ group, onDelete, focusAfterDelete }: OpenedGroupProps) {
    const { dialog, open, close } = useDialogs<DialogKind, Removal>('edit')
    const closeButton = useRef<ViewInstance>(null)
    const searchInput = useRef<TextInputInstance>(null)
    const removeButton = useRef<ViewInstance>(null)
    const nextButton = useRef<ViewInstance>(null)
    const deleteButton = useRef<ViewInstance>(null)
    const isMobile = useBreakpoint() === 'mobile'
    if (group === undefined) return null
    // On a phone, the focus in the search opens the keyboard, which covers the members
    const focusAfterAdd = () => {
        if (!isMobile) {
            searchInput.current?.focus()
            return
        }
        // On native, a press on a button leaves the keyboard open
        searchInput.current?.blur()
        closeButton.current?.focus()
    }
    const focusAfterRemoval = () => {
        const whenGone = isMobile
            ? (nextButton.current ?? closeButton.current)
            : searchInput.current
        // The removal takes the row away, with the button that opened the dialog. A refusal brings a new row and button
        const target = removeButton.current ?? whenGone
        target?.focus()
    }
    const restoreFocus = () => {
        if (dialog.kind === 'remove') focusAfterRemoval()
        // The drawer goes away in the same moment as the dialog, and the focus is in the dialog until then
        else if (deleteButton.current === null) focusAfterDelete()
        else deleteButton.current.focus()
    }
    // The dialogs are inside the drawer, which draws above each sheet that is not
    return (
        <DrawerContent aria-label={group.name}>
            <GroupHeader name={group.name} closeButton={closeButton} />
            {/* Not `DrawerBody`: the keyboard of Android would cover the persons that the search finds */}
            <KeyboardScrollView className="mb-6 mt-4 flex-1">
                <Description text={group.description} />
                <GroupMembers
                    group={group}
                    onAdded={focusAfterAdd}
                    onRemove={removal => open('remove', removal)}
                    searchInput={searchInput}
                    removal={dialog.row}
                    removeButton={removeButton}
                    nextButton={nextButton}
                />
            </KeyboardScrollView>
            <GroupActions
                onEdit={() => open('edit')}
                onDelete={() => open('delete')}
                deleteButton={deleteButton}
            />
            <GroupDialog
                key={dialog.id}
                dialog={dialog}
                group={group}
                onClose={close}
                onDelete={() => onDelete(group.id)}
                restoreFocus={restoreFocus}
            />
        </DrawerContent>
    )
}

function GroupHeader({ name, closeButton }: { name: string; closeButton: Ref<ViewInstance> }) {
    const mutedColor = useThemeColor('muted-foreground')
    return (
        <DrawerHeader className="items-start gap-3 pb-0">
            <Text className="min-w-0 flex-1 text-xl font-semibold text-foreground">{name}</Text>
            <DrawerCloseButton
                // As for the button of the delete below
                ref={closeButton as unknown as Ref<never>}
                className="-mr-3 -mt-2 p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring"
            >
                <X size={20} color={mutedColor} />
            </DrawerCloseButton>
        </DrawerHeader>
    )
}

/** It scrolls with the members: a long one would leave no place for them on a phone. */
function Description({ text }: { text: string | null }) {
    if (!text) return null
    return <Text className="mb-4 text-sm text-muted-foreground">{text}</Text>
}

interface GroupActionsProps {
    onEdit: () => void
    onDelete: () => void
    deleteButton: Ref<ViewInstance>
}

function GroupActions({ onEdit, onDelete, deleteButton }: GroupActionsProps) {
    const touchTarget = useTouchTarget()
    return (
        <DrawerFooter className="flex-row flex-wrap justify-between border-t border-border sm:justify-between">
            <Button variant="outline" size="sm" className={touchTarget} onPress={onEdit}>
                <ButtonIcon as={Pencil} />
                <ButtonText>Edit group</ButtonText>
            </Button>
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={deleteButton as unknown as Ref<never>}
                variant="ghost"
                size="sm"
                className={touchTarget}
                onPress={onDelete}
            >
                <ButtonIcon as={Trash2} className="text-danger" />
                <ButtonText className="text-danger">Delete group</ButtonText>
            </Button>
        </DrawerFooter>
    )
}

interface GroupDialogProps {
    dialog: OpenedDialog<DialogKind, Removal>
    group: Group
    onClose: () => void
    onDelete: () => void
    /** For the two dialogs that can take away the button that opened them. */
    restoreFocus: () => void
}

function GroupDialog({ dialog, group, onClose, onDelete, restoreFocus }: GroupDialogProps) {
    const { isOpen, kind, row: removal } = dialog
    if (kind === 'remove' && removal) {
        return (
            <RemoveMemberDialog
                isOpen={isOpen}
                member={removal.member}
                onClose={onClose}
                onRestoreFocus={restoreFocus}
            />
        )
    }
    if (kind === 'delete') {
        return (
            <ConfirmDialog
                isOpen={isOpen}
                onClose={onClose}
                onConfirm={onDelete}
                title="Delete group"
                message={deleteMessage(group.name)}
                confirmLabel="Delete"
                isDestructive
                onRestoreFocus={restoreFocus}
            />
        )
    }
    return (
        <GroupFormDialog
            title="Edit group"
            isOpen={isOpen}
            onClose={onClose}
            onSaved={onClose}
            group={group}
        />
    )
}

const deleteMessage = (name: string) =>
    `Delete “${name}”? The members lose all that is shared with the group. They keep what is shared with them directly.`

/** Two members can have the same name. */
function nameWithEmail(member: GroupMember) {
    const { name, email } = member.user ?? {}
    return name && email ? `${name} (${email})` : nameOfMember(member)
}

interface RemoveMemberDialogProps {
    isOpen: boolean
    member: GroupMember
    onClose: () => void
    onRestoreFocus: () => void
}

function RemoveMemberDialog(props: RemoveMemberDialogProps) {
    const { isOpen, member, onClose, onRestoreFocus } = props
    const { removeMember } = useGroupMutations()
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={onClose}
            // Also after a failure, which shows a message of its own
            onConfirm={() => removeMember.mutate(member.id, { onSettled: onClose })}
            title="Remove from the group"
            message={`Remove ${nameWithEmail(member)}? This person loses all that the group gives.`}
            confirmLabel="Remove"
            isDestructive
            isSubmitting={removeMember.isPending}
            onRestoreFocus={onRestoreFocus}
        />
    )
}
