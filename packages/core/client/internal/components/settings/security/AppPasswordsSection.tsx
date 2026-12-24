import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { scopeLabels } from '@tinycld/core/client/internal/components/settings/security/security-format'
import {
    type AppPasswordRow,
    type CreatedAppPassword,
    useAppPasswords,
    useCreateAppPassword,
    useRevokeAppPassword,
} from '@tinycld/core/client/internal/components/settings/security/use-app-passwords'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { WhenGone } from '@tinycld/core/client/internal/components/settings/WhenGone'
import { copyText } from '@tinycld/core/client/internal/lib/copy-text'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput } from '@tinycld/core/client/ui/form'
import { formatDate, formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { Check, Copy, Trash2 } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

/** What a dialog is about: the password that the server just gave, or the row to revoke. */
type Opened = { created: CreatedAppPassword } | { revoked: AppPasswordRow }

export function AppPasswordsSection() {
    const { rows, isError } = useAppPasswords()
    const revoke = useRevokeAppPassword()
    const { dialog, open, close, dropRow } = useDialogs<'create' | 'created' | 'revoke', Opened>(
        'create'
    )
    const createButton = useRef<ViewInstance>(null)
    const touchTarget = useTouchTarget()

    const row = dialog.row
    const created = row && 'created' in row ? row.created : undefined
    const revoked = row && 'revoked' in row ? row.revoked : undefined
    const isOpen = (kind: typeof dialog.kind) => dialog.isOpen && dialog.kind === kind
    const focusCreate = () => {
        if (createButton.current) moveFocus(createButton.current)
    }
    const items = rows.map(item => (
        <AppPasswordItem
            key={item.id}
            row={item}
            onRevoke={() => open('revoke', { revoked: item })}
        />
    ))
    return (
        <SettingsGroup title="App passwords">
            <View className="gap-3 p-4">
                <Text className="text-sm text-muted-foreground">
                    Mail, calendar, contacts and file apps cannot ask for a second step. Give each
                    one its own app password. With two-step verification, your account password does
                    not work in them.
                </Text>
                <LoadNote isVisible={isError} />
                <View className="flex-row">
                    <Button
                        // The type of the library says that the ref gets the props, and it gets the view
                        ref={createButton as unknown as Ref<never>}
                        testID="app-password-create"
                        variant="outline"
                        size="sm"
                        className={touchTarget}
                        onPress={() => open('create')}
                    >
                        <ButtonText>Create an app password</ButtonText>
                    </Button>
                </View>
            </View>
            {items}
            <CreateDialog
                key={`create-${dialog.id}`}
                isOpen={isOpen('create')}
                onClose={close}
                onCreated={made => open('created', { created: made })}
            />
            <CreatedDialog
                key={`created-${dialog.id}`}
                created={created}
                isOpen={isOpen('created')}
                onClose={close}
                onGone={dropRow}
                // The form that opened it is gone
                onRestoreFocus={focusCreate}
            />
            <ConfirmDialog
                isOpen={isOpen('revoke')}
                onClose={close}
                onConfirm={() => {
                    // Also after a failure, which shows a message of its own
                    if (revoked) revoke.mutate(revoked.id, { onSettled: close })
                }}
                title="Revoke app password"
                message={`"${revoked?.name ?? ''}" cannot sign in from then on. You cannot undo this.`}
                confirmLabel="Revoke"
                confirmTestID="app-password-revoke"
                isDestructive
                isSubmitting={revoke.isPending}
                onRestoreFocus={focusCreate}
            />
        </SettingsGroup>
    )
}

function LoadNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text accessibilityRole="alert" className="text-sm text-foreground">
            Your app passwords did not load.
        </Text>
    )
}

const lastUse = (at: number | null | undefined) =>
    at ? `last used ${formatTimeAgo(at)}` : 'not used yet'

function AppPasswordItem({ row, onRevoke }: { row: AppPasswordRow; onRevoke: () => void }) {
    return (
        <View
            testID="app-password-row"
            className="min-h-16 flex-row items-center gap-3 border-t border-border py-2 pr-2 pl-4"
        >
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{row.name}</Text>
                <Text className="text-sm text-muted-foreground">{scopeLabels(row.scopes)}</Text>
                <Text className="text-sm text-muted-foreground">
                    {`Created ${formatDate(row.created)}, ${lastUse(row.last_used)}`}
                </Text>
            </View>
            <RowAction label={`Revoke ${row.name}`} icon={Trash2} onPress={onRevoke} />
        </View>
    )
}

interface CreateDialogProps {
    isOpen: boolean
    onClose: () => void
    onCreated: (created: CreatedAppPassword) => void
}

function CreateDialog({ isOpen, onClose, onCreated }: CreateDialogProps) {
    const { control, error, isBusy, inputRef, proofDialog, send } = useCreateAppPassword(onCreated)
    // The answer has the only copy of the password, so the form stays until then
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title="Create an app password">
            <Dialog.Body>
                <Refusal message={error ?? undefined} />
                <TextInput
                    control={control}
                    name="name"
                    testID="app-password-name"
                    label="Name"
                    hint="The app or the device that uses it."
                    placeholder="Thunderbird on my laptop"
                    inputRef={inputRef}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={send}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Create"
                    onPress={send}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="app-password-send"
                />
            </Dialog.Footer>
            {proofDialog}
        </Dialog>
    )
}

interface CreatedDialogProps {
    created: CreatedAppPassword | undefined
    isOpen: boolean
    onClose: () => void
    /** The dialog is closed and off the screen. The caller must forget the password then. */
    onGone: () => void
    onRestoreFocus: () => void
}

function CreatedDialog({ created, isOpen, onClose, onGone, onRestoreFocus }: CreatedDialogProps) {
    if (created === undefined) return null
    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Your new app password"
            onRestoreFocus={onRestoreFocus}
        >
            <Dialog.Body>
                <CreatedPassword created={created} />
                <WhenGone run={onGone} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.ActionButton
                    label="Done"
                    onPress={onClose}
                    requiresServer={false}
                    testID="app-password-done"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function CreatedPassword({ created: { name, password } }: { created: CreatedAppPassword }) {
    const touchTarget = useTouchTarget()
    // The mutation has no password in it: its data and its variables stay in a cache
    const copy = useMutation({ mutationFn: () => copyText(password) })
    const isCopied = copy.isSuccess
    return (
        <View className="gap-3">
            <Text className="text-sm text-foreground">
                {`Paste it into "${name}" where it asks for your password. You will not see it again.`}
            </Text>
            <View className="rounded-lg border border-border bg-surface p-3">
                <Text
                    testID="app-password-value"
                    selectable
                    className="text-center font-mono text-base text-foreground"
                >
                    {password}
                </Text>
            </View>
            <View className="flex-row">
                <Button
                    testID="app-password-copy"
                    size="sm"
                    className={touchTarget}
                    onPress={() => copy.mutate()}
                >
                    <ButtonIcon as={isCopied ? Check : Copy} />
                    <ButtonText>{isCopied ? 'Copied' : 'Copy password'}</ButtonText>
                </Button>
            </View>
        </View>
    )
}
