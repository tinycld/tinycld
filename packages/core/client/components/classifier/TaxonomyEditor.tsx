import { Announcement } from '@tinycld/core/client/internal/components/Announcement'
import { TaxonomyRow } from '@tinycld/core/client/internal/components/classifier/TaxonomyRow'
import {
    type TaxonomyForm,
    useTaxonomyForm,
} from '@tinycld/core/client/internal/components/classifier/use-taxonomy-form'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import type { TaxonomyPreset } from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import type { TaxonomyScope } from '@tinycld/core/client/lib/classifier/use-taxonomy'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { FormErrorSummary, SelectInput, useForm } from '@tinycld/core/client/ui/form'
import { type Ref, useEffect, useRef } from 'react'
import { View, type ViewInstance } from 'react-native'

interface TaxonomyEditorProps {
    /** The name of the package that classifies with these labels. */
    app: string
    scope: TaxonomyScope
    /** Lists that the user can start from. */
    presets: readonly TaxonomyPreset[]
    /** The name of the switch in each row, such as "Archive the mail". */
    autoActionLabel: string
    isVisible: boolean
    testID: string
}

/**
 * The labels from which the classifier chooses for a package, with their order and the text that says when to use each
 * one. Put it in a screen that scrolls, below a title of its own. The server refuses the labels of the organization from
 * a member, so show `scope="org"` only to an owner or an admin.
 *
 * It asks before the user leaves the page with labels that are not saved. A change of `app`, `scope` or `isVisible` is
 * no move of the page, and drops them.
 */
export function TaxonomyEditor({ isVisible, ...props }: TaxonomyEditorProps) {
    if (!isVisible) return null
    // Another list starts new: a typed row of this one must not go into it
    return <Editor key={`${props.scope}/${props.app}`} {...props} />
}

function Editor(props: Omit<TaxonomyEditorProps, 'isVisible'>) {
    const { app, scope, presets, autoActionLabel, testID } = props
    const form = useTaxonomyForm(app, scope, presets)
    const focusAfterRemoval = useRef<string>(null)
    const addButton = useRef<ViewInstance>(null)
    const question = <LeaveQuestion isDirty={form.isDirty} isSaving={form.isSaving} />
    // An empty list would look like the saved one
    if (!form.isReady) {
        return (
            <>
                <LoadFailure
                    testID={`${testID}-failure`}
                    isVisible={form.isError}
                    onRetry={form.retry}
                />
                {question}
            </>
        )
    }
    const rows = form.rows.map((row, index) => (
        <TaxonomyRow
            key={row.id}
            form={form}
            row={row}
            index={index}
            autoActionLabel={autoActionLabel}
            onRemove={() => {
                const neighbour = form.rows[index + 1] ?? form.rows[index - 1]
                focusAfterRemoval.current = neighbour?.id ?? null
                // No row is left to take the focus
                if (neighbour === undefined && addButton.current) moveFocus(addButton.current)
                form.remove(index)
            }}
            focusAfterRemoval={focusAfterRemoval}
            testID={testID}
        />
    ))
    return (
        <View className="gap-3" testID={testID}>
            <PresetPicker presets={presets} onApply={form.applyPreset} testID={testID} />
            {rows}
            <Announcement {...form.moves.announcement} />
            <FormErrorSummary
                testID={`${testID}-error`}
                errors={form.listErrors}
                title={null}
                isEnabled
            />
            <EditorButtons form={form} addButton={addButton} testID={testID} />
            {question}
        </View>
    )
}

interface LeaveQuestionProps {
    isDirty: boolean
    isSaving: boolean
}

/** Holds a move away from the page while a label is not saved, and asks. */
function LeaveQuestion({ isDirty, isSaving }: LeaveQuestionProps) {
    const { isConfirming, cancel, discard } = useLeaveGuard(isDirty)
    // The save ended well while the question was open: nothing is left to ask, and the user wanted to leave
    const isAnswered = isConfirming && !isDirty
    useEffect(() => {
        if (isAnswered) discard()
    }, [isAnswered, discard])
    return (
        <ConfirmDialog
            isOpen={isConfirming && isDirty}
            onClose={cancel}
            // A move that removes the page can come while another page is above it, and it waits for the answer
            closesOnNavigate={false}
            onConfirm={discard}
            {...(isSaving ? SAVING_QUESTION : DISCARD_QUESTION)}
            cancelLabel="Keep editing"
            requiresServer={false}
        />
    )
}

const DISCARD_QUESTION = {
    title: 'Discard changes?',
    message: 'Your changes to these labels are not saved.',
    confirmLabel: 'Discard',
    isDestructive: true,
}

// The write is on its way, so to leave discards nothing yet. A late refusal shows a message, but the rows are gone.
const SAVING_QUESTION = {
    title: 'Leave during the save?',
    message: 'The labels are still being saved. If the save fails, your changes are lost.',
    confirmLabel: 'Leave',
    isDestructive: false,
}

interface EditorButtonsProps {
    form: TaxonomyForm
    addButton: Ref<ViewInstance>
    testID: string
}

function EditorButtons({ form, addButton, testID }: EditorButtonsProps) {
    const touchHeight = useCoarsePointer() ? 'min-h-11' : ''
    return (
        <View className="flex-row flex-wrap gap-2">
            <Button
                // The type of the library has no element for it
                ref={addButton as unknown as Ref<never>}
                variant="outline"
                onPress={form.add}
                isDisabled={!form.canAdd}
                className={touchHeight}
                testID={`${testID}-add`}
            >
                <ButtonText>Add label</ButtonText>
            </Button>
            <ServerActionButton
                accessibilityLabel="Save the labels"
                onPress={form.submit}
                isDisabled={!form.canSave}
                className={touchHeight}
                testID={`${testID}-save`}
            >
                <ButtonText>{form.isSaving ? 'Saving…' : 'Save'}</ButtonText>
            </ServerActionButton>
        </View>
    )
}

interface PresetPickerProps {
    presets: readonly TaxonomyPreset[]
    onApply: (id: string) => void
    testID: string
}

/** A form of its own: the choice is no part of the labels. */
function PresetPicker({ presets, onApply, testID }: PresetPickerProps) {
    const { control, setValue } = useForm({ defaultValues: { preset: '' } })
    if (presets.length === 0) return null
    const options = presets.map(({ id, label }) => ({ value: id, label }))
    return (
        <SelectInput
            control={control}
            name="preset"
            label="Start from a preset"
            placeholder="Choose a preset"
            hint="It takes the place of all labels below. Nothing changes until you save."
            options={options}
            onValueChange={id => {
                onApply(id)
                // Empty again, so that the same preset can be chosen a second time
                setValue('preset', '')
            }}
            testID={`${testID}-preset`}
        />
    )
}
