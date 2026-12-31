import { DraftsNote } from '@tinycld/core/client/internal/components/settings/DraftsNote'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    HeirField,
    useHeirs,
} from '@tinycld/core/client/internal/components/settings/members/HeirField'
import {
    type PackageWork,
    type RemovalAnswer,
    removalNews,
    rulesNotMoved,
    workOf,
    workTitle,
} from '@tinycld/core/client/internal/lib/members/handover'
import { type Member, memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useRemovalDrafts } from '@tinycld/core/client/internal/lib/members/use-removal-drafts'
import {
    useRemovalPreview,
    useRemoveMember,
} from '@tinycld/core/client/internal/lib/members/use-remove-member'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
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
import { type ReactNode, useEffect, useRef } from 'react'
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
        description: `Records stay with the name of ${name}. Published reports go to an owner or an admin. Shared report drafts stay. Report drafts that are not shared are deleted. The shared links close, and the rules that ${name} owns stop.`,
    },
    {
        value: 'give',
        label: 'Give their work to another person',
        description: `The records that ${name} owns, also the report drafts, get a new owner. The personal rules stop.`,
    },
]

/** The persons below "Find the new owner": five rows of 44 and the note. */
const HEIR_RESULTS_PX = 260

/** Long enough for a list of counts. */
const NEWS_MS = 12_000

function showNews(name: string, body: string | null) {
    if (body === null) return
    const title = `${name} is removed`
    useToastStore.getState().addToast({ title, body, variant: 'info', duration: NEWS_MS })
}

function useRemoval(member: Member, isOpen: boolean, onRemoved: () => void) {
    const name = memberName(member)
    const nameInput = useRef<TextInputInstance>(null)
    const focusName = () => {
        if (!form.isGone()) nameInput.current?.focus()
    }
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusName })
    const remove = useRemoveMember(withProof)
    const preview = useRemovalPreview(member.id, withProof)
    const drafts = useRemovalDrafts(member.id, isOpen)
    const { available: canSend } = useWritesAvailable()
    const form = useAuthForm({
        schema: removalSchema(name),
        defaultValues: { confirm: '', work: 'keep', heir: '' },
        operation: 'members.remove',
        isReusable: true,
        save: async ({ work, heir }) => {
            const isGiven = work === 'give'
            const shown = isGiven ? (preview.data ?? null) : null
            try {
                const heirId = isGiven ? heir : null
                const done = await remove({ userId: member.id, name, heirId })
                if (done !== null) showNews(name, removalNews(name, done, shown))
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
    const heirList = useHeirs(member.id, isGiving)
    const heir = heirList.heirs.find(({ id }) => id === heirId)
    const { mutate: count, variables: countedHeir } = preview
    const isCountOfHeir = heir !== undefined && countedHeir?.id === heir.id
    const isOldCount = isCountOfHeir && countedHeir.isGuest !== heir.isGuest
    const isCounted = isCountOfHeir && !isOldCount && preview.isSuccess
    const isReady = isFormSubmittable(useFormState({ control })) && (!isGiving || isCounted)
    const chooseHeir = (id: string) => {
        setValue('heir', id, { shouldValidate: true })
        const chosen = heirList.heirs.find(person => person.id === id)
        if (chosen) count(chosen)
    }
    // Another manager can make a guest of the chosen person, or a member of a guest. Then other work moves
    useEffect(() => {
        if (isOldCount && !isBusy) count(heir)
    }, [isOldCount, isBusy, heir, count])
    // Another manager can disable or remove the chosen person. When that is taken back, an old count must not come back
    // with the person.
    const isHeirGone = heirId !== '' && heir === undefined
    useEffect(() => {
        if (isHeirGone) setValue('heir', '', { shouldValidate: true })
    }, [isHeirGone, setValue])
    return {
        ...form,
        name,
        nameInput,
        proofDialog,
        preview,
        drafts,
        heirList,
        heir,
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
    onRestoreFocus: (() => void) | undefined
}

/** Removes a member for ever, after the manager typed the name. Give it a new `key` for each open. */
export function RemoveMemberDialog(props: RemoveMemberDialogProps) {
    const { member, isOpen, onClose, onRemoved, onRestoreFocus } = props
    const form = useRemoval(member, isOpen, onRemoved)
    const { control, name, isBusy, send, preview, heir } = form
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
            <Dialog.Body spaceBelowField={HEIR_RESULTS_PX}>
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
                    <DraftsNote
                        isVisible={!form.isGiving}
                        count={form.drafts}
                        testID="member-remove-drafts"
                    />
                    <Heir isVisible={form.isGiving}>
                        <HeirField
                            list={form.heirList}
                            chosen={heir}
                            onChange={form.chooseHeir}
                            isDisabled={isBusy}
                        />
                        <Preview
                            isVisible={heir !== undefined}
                            isGuest={heir?.isGuest === true}
                            preview={preview}
                            onRetry={() => form.chooseHeir(heir?.id ?? '')}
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
    /** The new owner is a guest. */
    isGuest: boolean
    preview: ReturnType<typeof useRemovalPreview>
    onRetry: () => void
}

/** What the chosen person gets. Without it the manager does not know what the press does, so the button is off. */
function Preview({ isVisible, isGuest, preview, onRetry }: PreviewProps) {
    const { data, error, isPending } = preview
    if (!isVisible) return null
    return (
        <View testID="member-remove-preview" accessibilityLiveRegion="polite" className="gap-2">
            <GuestNote isVisible={isGuest} />
            <Counting isVisible={isPending} />
            <PreviewFailure error={error} onRetry={onRetry} />
            <Moved answer={data} />
        </View>
    )
}

/** Also when the count has no rule and no link: each package names its own counts, so core cannot know which are links. */
function GuestNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="heir-guest-note" className="text-sm text-foreground">
            A guest cannot own shared links or rules of the organization. The links close, also
            those that the new owner has already, and the rules go off. The guest gets the reports,
            published reports too, and can change, share and delete them. Nobody can delete a report
            that comes with an app.
        </Text>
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
    const packages = workOf(answer, installed).map(work => (
        <PackageCounts key={work.name} work={work} />
    ))
    return (
        <View className="gap-2 rounded-lg bg-surface-secondary p-3">
            <Text className="text-sm font-medium text-foreground">{workTitle(answer)}</Text>
            {packages}
            <RulesNote count={rulesNotMoved(answer)} />
        </View>
    )
}

function PackageCounts({ work }: { work: PackageWork }) {
    const rows = work.counts.map(({ key, label, count }) => (
        <View key={key} className="flex-row justify-between gap-3">
            <Text className="min-w-0 flex-1 text-sm text-foreground">{label}</Text>
            <Text className="text-sm text-foreground">{count}</Text>
        </View>
    ))
    return (
        <View testID={`work-of-${work.name}`} className="gap-1">
            <Text className="text-sm text-muted-foreground">{work.label}</Text>
            {rows}
        </View>
    )
}

function RulesNote({ count }: { count: number }) {
    if (count === 0) return null
    const text =
        count === 1
            ? '1 rule of the organization cannot go to this person, because only an owner or an admin can own it. An admin can turn it on again later and then owns it.'
            : `${count} rules of the organization cannot go to this person, because only an owner or an admin can own them. An admin can turn them on again later and then owns them.`
    return (
        <Text testID="rules-not-moved" className="text-sm text-foreground">
            {text}
        </Text>
    )
}
