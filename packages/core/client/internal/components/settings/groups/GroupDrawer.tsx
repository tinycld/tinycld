import type { FlashListRef } from '@shopify/flash-list'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { AboveKeyboard } from '@tinycld/core/client/internal/components/AboveKeyboard'
import {
    showRow,
    useFocusTarget,
} from '@tinycld/core/client/internal/components/labels/use-focus-target'
import { GroupFormDialog } from '@tinycld/core/client/internal/components/settings/groups/GroupFormDialog'
import {
    GroupMembers,
    nameOfMember,
    type Removal,
} from '@tinycld/core/client/internal/components/settings/groups/GroupMembers'
import {
    type Group,
    type GroupMember,
    useDeleteGroup,
    useGroupMutations,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    type OpenedDialog,
    useDialogs,
} from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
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
import { type Ref, useEffect, useEffectEvent, useRef } from 'react'
import { Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

interface GroupDrawerProps {
    /** The drawer is open while there is a group. */
    group: Group | undefined
    onClose: () => void
    onRestoreFocus: () => void
}

export function GroupDrawer({ group, onClose, onRestoreFocus }: GroupDrawerProps) {
    return (
        <Drawer
            isOpen={group !== undefined}
            onClose={onClose}
            anchor="right"
            onRestoreFocus={onRestoreFocus}
        >
            <DrawerBackdrop hasOwnClose />
            <OpenedGroup key={group?.id} group={group} />
        </Drawer>
    )
}

type DialogKind = 'edit' | 'remove' | 'delete'

function OpenedGroup({ group }: Pick<GroupDrawerProps, 'group'>) {
    const { dialog, open, close } = useDialogs<DialogKind, Removal>('edit')
    const closeButton = useRef<ViewInstance>(null)
    const searchInput = useRef<TextInputInstance>(null)
    const removeButton = useRef<ViewInstance>(null)
    const next = useFocusTarget()
    const list = useRef<FlashListRef<GroupMember>>(null)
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
        if (closeButton.current) moveFocus(closeButton.current)
    }
    const focusClose = () => {
        if (closeButton.current) moveFocus(closeButton.current)
    }
    // The row of the next member can be out of the page: the list then brings it, and it takes the focus
    const focusNext = (nextId: string | undefined) => {
        if (nextId === undefined || !showRow(list.current, nextId)) return focusClose()
        next.focus()
    }
    const focusAfterRemoval = () => {
        // The removal takes the row away, with the button that opened the dialog. A refusal brings a new row and button
        if (removeButton.current) moveFocus(removeButton.current)
        // A field takes the focus itself on both platforms
        else if (!isMobile) searchInput.current?.focus()
        else focusNext(dialog.row?.nextId)
    }
    // The dialogs are inside the drawer, which draws above each sheet that is not
    return (
        <DrawerContent aria-label={group.name}>
            <GroupHeader name={group.name} closeButton={closeButton} />
            {/* Not `DrawerBody`: the keyboard of Android would cover the persons that the search finds */}
            <View className="mt-4 flex-1">
                <AboveKeyboard>
                    <GroupMembers
                        group={group}
                        onAdded={focusAfterAdd}
                        onRemove={removal => open('remove', removal)}
                        searchInput={searchInput}
                        removal={dialog.row}
                        removeButton={removeButton}
                        nextButton={next.ref}
                        list={list}
                        above={<Description text={group.description} />}
                        below={
                            <SlotEntries name="core.groupDrawer" props={{ groupId: group.id }} />
                        }
                    />
                </AboveKeyboard>
            </View>
            <GroupActions onEdit={() => open('edit')} onDelete={() => open('delete')} />
            <GroupDialog
                key={dialog.id}
                dialog={dialog}
                group={group}
                onClose={close}
                focusAfterRemoval={focusAfterRemoval}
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
}

function GroupActions({ onEdit, onDelete }: GroupActionsProps) {
    const touchTarget = useTouchTarget()
    return (
        <DrawerFooter className="flex-row flex-wrap justify-between border-t border-border sm:justify-between">
            <Button variant="outline" size="sm" className={touchTarget} onPress={onEdit}>
                <ButtonIcon as={Pencil} />
                <ButtonText>Edit group</ButtonText>
            </Button>
            <Button variant="ghost" size="sm" className={touchTarget} onPress={onDelete}>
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
    /** The removal takes away the button that opened its dialog. */
    focusAfterRemoval: () => void
}

function GroupDialog({ dialog, group, onClose, focusAfterRemoval }: GroupDialogProps) {
    const { isOpen, kind, row: removal } = dialog
    if (kind === 'remove' && removal) {
        return (
            <RemoveMemberDialog
                isOpen={isOpen}
                groupId={group.id}
                member={removal.member}
                onClose={onClose}
                onRestoreFocus={focusAfterRemoval}
            />
        )
    }
    if (kind === 'delete') {
        return <DeleteGroupDialog isOpen={isOpen} group={group} onClose={onClose} />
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

interface DeleteGroupDialogProps {
    isOpen: boolean
    group: Group
    onClose: () => void
}

/** The delete takes the group out of the live list, and the drawer then goes away with this dialog. */
function DeleteGroupDialog({ isOpen, group, onClose }: DeleteGroupDialogProps) {
    const { submit, isBusy, isGone, error } = useDeleteGroup(group)
    const confirmButton = useRef<ViewInstance>(null)
    const hasFailed = error !== null && !isBusy
    const focusAfterFailure = useEffectEvent(() => {
        if (!isGone() && confirmButton.current) moveFocus(confirmButton.current)
    })
    // The browser took the focus from the button, which was off. Only after this render is it on again
    useEffect(() => {
        if (hasFailed) focusAfterFailure()
    }, [hasFailed])
    // A failure shows here, so the dialog stays until the answer
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <ConfirmDialog
            isOpen={isOpen}
            onClose={close}
            onConfirm={submit}
            title="Delete group"
            message={deleteMessage(group.name)}
            confirmLabel={isBusy ? 'Deleting…' : 'Delete'}
            isDestructive
            isSubmitting={isBusy}
            confirmRef={confirmButton}
        >
            <SlotEntries
                name="core.groupMemberRemoval"
                props={{ groupId: group.id, userId: null }}
            />
            <Refusal message={error ?? undefined} />
        </ConfirmDialog>
    )
}

/** Two members can have the same name. */
function nameWithEmail(member: GroupMember) {
    const { name, email } = member.user ?? {}
    return name && email ? `${name} (${email})` : nameOfMember(member)
}

interface RemoveMemberDialogProps {
    isOpen: boolean
    groupId: string
    member: GroupMember
    onClose: () => void
    onRestoreFocus: () => void
}

function RemoveMemberDialog(props: RemoveMemberDialogProps) {
    const { isOpen, groupId, member, onClose, onRestoreFocus } = props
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
        >
            <SlotEntries
                name="core.groupMemberRemoval"
                props={{ groupId, userId: member.userId }}
            />
        </ConfirmDialog>
    )
}
