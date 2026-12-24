import { TaxonomyRow } from '@tinycld/core/client/internal/components/classifier/TaxonomyRow'
import {
    type TaxonomyForm,
    useTaxonomyForm,
} from '@tinycld/core/client/internal/components/classifier/use-taxonomy-form'
import { MoveAnnouncement } from '@tinycld/core/client/internal/components/MoveAnnouncement'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import type { TaxonomyPreset } from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import type { TaxonomyScope } from '@tinycld/core/client/lib/classifier/use-taxonomy'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormErrorSummary, SelectInput, useForm } from '@tinycld/core/client/ui/form'
import { type Ref, useRef } from 'react'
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
    // An empty list would look like the saved one
    if (!form.isReady) {
        return (
            <LoadFailure
                testID={`${testID}-failure`}
                isVisible={form.isError}
                onRetry={form.retry}
            />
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
            <MoveAnnouncement {...form.moves.announcement} />
            <FormErrorSummary
                testID={`${testID}-error`}
                errors={form.listErrors}
                title={null}
                isEnabled
            />
            <EditorButtons form={form} addButton={addButton} testID={testID} />
        </View>
    )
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
    return (
        <SelectInput
            control={control}
            name="preset"
            label="Start from a preset"
            placeholder="Choose a preset"
            hint="It takes the place of all labels below. Nothing changes until you save."
            options={presets.map(({ id, label }) => ({ value: id, label }))}
            onValueChange={id => {
                onApply(id)
                // Empty again, so that the same preset can be chosen a second time
                setValue('preset', '')
            }}
            testID={`${testID}-preset`}
        />
    )
}
