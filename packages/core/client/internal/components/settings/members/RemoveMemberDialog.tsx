import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { HeirField } from '@tinycld/core/client/internal/components/settings/members/HeirField'
import {
    movedWork,
    type RemovalAnswer,
    rulesNotMoved,
} from '@tinycld/core/client/internal/lib/members/handover'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import {
    useRemovalPreview,
    useRemoveMember,
} from '@tinycld/core/client/internal/lib/members/use-remove-member'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    confirmTextSchema,
    isFormSubmittable,
    RadioInput,
    TextInput,
    useWatch,
    z,
} from '@tinycld/core/client/ui/form'
import { type ReactNode, useRef } from 'react'
import { useFormState } from 'react-hook-form'
import { Text, type TextInputInstance, View } from 'react-native'

const removalSchema = (name: string) =>
    confirmTextSchema(name, { ignoreCase: true })
        .extend({ work: z.enum(['keep', 'give']), heir: z.string() })
        .refine(({ work, heir }) => work === 'keep' || heir !== '', {
            path: ['heir'],
            message: 'Choose who gets the work',
        })

const workOptions = (name: string) => [
    {
        value: 'keep',
        label: 'Keep their work',
        description: `All records stay as they are, with the name of ${name}. The rules that ${name} owns go off.`,
    },
    {
        value: 'give',
        label: 'Give their work to another person',
        description: `The records that ${name} owns get a new owner. The personal rules go off.`,
    },
]

function useRemoval(member: Member, onRemoved: () => void) {
    const name = memberName(member)
    const nameInput = useRef<TextInputInstance>(null)
    const focusName = () => {
        if (!form.isGone()) nameInput.current?.focus()
    }
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusName })
    const remove = useRemoveMember(withProof)
    const preview = useRemovalPreview(member.id, withProof)
    const { available: canSend } = useWritesAvailable()
    const form = useAuthForm({
        schema: removalSchema(name),
        defaultValues: { confirm: '', work: 'keep', heir: '' },
        operation: 'members.remove',
        isReusable: true,
        save: async ({ work, heir }) => {
            try {
                await remove({ userId: member.id, name, heirId: work === 'give' ? heir : null })
            } catch (failure) {
                // The browser took the focus from the button, which was off
                focusName()
                throw failure
            }
        },
        onSaved: onRemoved,
    })
    const { control, isBusy, setValue } = form
    const [work, heirId] = useWatch({ control, name: ['work', 'heir'] })
    const isGiving = work === 'give'
    const isPreviewed = preview.isSuccess && preview.variables === heirId
    const isReady = isFormSubmittable(useFormState({ control })) && (!isGiving || isPreviewed)
    const chooseHeir = (id: string) => {
        setValue('heir', id, { shouldValidate: true })
        if (id !== '') preview.mutate(id)
    }
    return {
        ...form,
        name,
        nameInput,
        proofDialog,
        preview,
        heirId,
        chooseHeir,
        isGiving,
        canRemove: isReady && !isBusy,
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend && isReady) form.submit()
        },
    }
}

interface RemoveMemberDialogProps {
    member: Member
    isOpen: boolean
    onClose: () => void
    onRemoved: () => void
    onRestoreFocus: () => void
}

/** Removes a member for ever, after the manager typed the name. Give it a new `key` for each open. */
export function RemoveMemberDialog(props: RemoveMemberDialogProps) {
    const { member, isOpen, onClose, onRemoved, onRestoreFocus } = props
    const form = useRemoval(member, onRemoved)
    const { control, name, isBusy, send, preview } = form
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isBusy) onClose()
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={close}
            title={`Remove ${name}`}
            size="lg"
            testID="member-remove-dialog"
            onRestoreFocus={onRestoreFocus}
        >
            <Dialog.Body>
                <Refusal message={form.error ?? undefined} />
                <Text className="text-sm text-foreground">
                    {`${name} loses the access at once. The sessions, the app passwords, an open invite and the devices for notifications go. The name and the avatar stay on the work.`}
                </Text>
                <Text className="text-sm font-semibold text-foreground">
                    This is final: nobody can bring the account back.
                </Text>
                <View>
                    <RadioInput
                        control={control}
                        name="work"
                        label="Work"
                        options={workOptions(name)}
                        disabled={isBusy}
                    />
                    <Heir isVisible={form.isGiving}>
                        <HeirField
                            leaverId={member.id}
                            value={form.heirId}
                            onChange={form.chooseHeir}
                            isDisabled={isBusy}
                        />
                        <Preview
                            isVisible={form.heirId !== ''}
                            preview={preview}
                            onRetry={() => form.chooseHeir(form.heirId)}
                        />
                    </Heir>
                    <TextInput
                        control={control}
                        name="confirm"
                        testID="member-remove-name"
                        label={`Type ${name} to confirm`}
                        inputRef={form.nameInput}
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        returnKeyType="done"
                        onSubmitEditing={send}
                    />
                </View>
                {form.proofDialog}
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label={isBusy ? 'Removing…' : 'Remove'}
                    onPress={send}
                    isDisabled={!form.canRemove}
                    isDestructive
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="member-remove-confirm"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function Heir({ isVisible, children }: { isVisible: boolean; children: ReactNode }) {
    if (!isVisible) return null
    return <View className="mb-3 gap-3">{children}</View>
}

interface PreviewProps {
    isVisible: boolean
    preview: ReturnType<typeof useRemovalPreview>
    onRetry: () => void
}

/** What the chosen person gets. Without it the manager does not know what the press does, so the button is off. */
function Preview({ isVisible, preview, onRetry }: PreviewProps) {
    const { data, error, isPending } = preview
    if (!isVisible) return null
    return (
        <View testID="member-remove-preview" accessibilityLiveRegion="polite" className="gap-2">
            <Counting isVisible={isPending} />
            <PreviewFailure error={error} onRetry={onRetry} />
            <Moved answer={data} />
        </View>
    )
}

function Counting({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Counting the work…</Text>
}

function PreviewFailure({ error, onRetry }: { error: Error | null; onRetry: () => void }) {
    const touchTarget = useTouchTarget()
    if (error === null) return null
    // Empty when the manager closed the dialog that asks for the password
    const text = errorToString(error) || 'The work is not counted, because you gave no proof.'
    return (
        <View className="gap-2">
            <Refusal message={text} />
            <View className="flex-row">
                <Button size="sm" variant="outline" className={touchTarget} onPress={onRetry}>
                    <ButtonText>Count again</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function Moved({ answer }: { answer: RemovalAnswer | undefined }) {
    const installed = usePackages()
    if (answer === undefined) return null
    const work = movedWork(answer, installed)
    const rows = work.map(({ name, label, count }) => (
        <View key={name} testID={`moved-${name}`} className="flex-row justify-between gap-3">
            <Text className="min-w-0 flex-1 text-sm text-foreground">{label}</Text>
            <Text className="text-sm text-foreground">{count}</Text>
        </View>
    ))
    return (
        <View className="gap-1 rounded-lg bg-surface-secondary p-3">
            <Text className="text-sm font-medium text-foreground">
                {work.length === 0
                    ? 'This person owns no work that can get a new owner.'
                    : 'Records that get the new owner:'}
            </Text>
            {rows}
            <RulesNote count={rulesNotMoved(answer)} />
        </View>
    )
}

function RulesNote({ count }: { count: number }) {
    if (count === 0) return null
    const subject = count === 1 ? '1 rule' : `${count} rules`
    return (
        <Text testID="rules-not-moved" className="text-sm text-foreground">
            {`${subject} of the organization cannot go to this person, because only an owner or an admin can own one. An admin can turn it on again later and then owns it.`}
        </Text>
    )
}
