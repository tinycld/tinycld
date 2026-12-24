import {
    type LabelValues,
    labelSchema,
} from '@tinycld/core/client/internal/components/labels/label-schema'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { hasCode } from '@tinycld/core/client/internal/lib/refusals'
import { useLabelMutations } from '@tinycld/core/client/lib/labels/use-label-mutations'
import type { Label } from '@tinycld/core/client/lib/labels/use-labels'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import {
    COLOR_PALETTE,
    ColorPickerGrid,
    DEFAULT_LABEL_COLOR,
} from '@tinycld/core/client/ui/color-picker'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    type Control,
    TextInput,
    Toggle,
    useController,
    useForm,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'

interface LabelFormDialogProps {
    title: string
    isOpen: boolean
    onClose: () => void
    /** The label to change. Without it, the dialog makes a new one. */
    label?: Label
}

/** Give it a new `key` for each open: the form then starts from the saved label. */
export function LabelFormDialog({ title, isOpen, onClose, label }: LabelFormDialogProps) {
    const { isAdmin } = useCurrentRole()
    const { control, refusal, isSaving, isMaybeSaved, save } = useLabelForm({ onClose, label })
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isSaving) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title={title}>
            <Dialog.Body>
                <Refusal message={refusal} />
                <TextInput
                    control={control}
                    name="name"
                    label="Name"
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={save}
                />
                <ColorField control={control} />
                <SharedToggle
                    control={control}
                    isVisible={isAdmin && label === undefined}
                    isFixed={isMaybeSaved}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={save}
                    isDisabled={isSaving}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function useLabelForm({ onClose, label }: Pick<LabelFormDialogProps, 'onClose' | 'label'>) {
    const { control, handleSubmit, setError, getValues, formState } = useForm<LabelValues>({
        resolver: zodResolver(labelSchema),
        defaultValues: {
            name: label?.name ?? '',
            color: label?.color ?? DEFAULT_LABEL_COLOR,
            isShared: false,
        },
    })
    const { id } = useNewRecordId()
    // The server can have the label after a save with no answer, and there it stays shared or personal
    const [isMaybeSaved, setIsMaybeSaved] = useState(false)
    const { createLabel, updateLabel } = useLabelMutations({
        setError,
        getValues,
        rootMessage: true,
    })
    const isSaving = createLabel.isPending || updateLabel.isPending
    // The button disables itself; this also stops the Enter key
    const canSave = useWritesAvailable().available && !isSaving
    const save = handleSubmit(({ isShared, ...values }) => {
        if (!canSave) return
        if (label) {
            updateLabel.mutate({ id: label.id, ...values }, { onSuccess: onClose })
            return
        }
        const onError = (error: unknown) => {
            if (hasCode('unknown_outcome')(error)) setIsMaybeSaved(true)
        }
        createLabel.mutate({ id, ...values, isShared }, { onSuccess: onClose, onError })
    })
    return {
        control,
        refusal: formState.errors.root?.message,
        isSaving,
        isMaybeSaved,
        save: () => void save(),
    }
}

function ColorField({ control }: { control: Control<LabelValues> }) {
    const { field } = useController({ control, name: 'color' })
    // The ring of the swatch alone is hard to see, and a screen reader does not say it
    const name = COLOR_PALETTE.find(({ hex }) => hex === field.value)?.label ?? 'Other'
    return (
        <View className="gap-1.5">
            <View className="flex-row items-center gap-2">
                <Text className="text-sm font-semibold text-foreground">Color</Text>
                <LabelDot color={field.value} />
                <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
                    {name}
                </Text>
            </View>
            <View className="-mx-2">
                <ColorPickerGrid selected={field.value} onSelect={field.onChange} />
            </View>
        </View>
    )
}

interface SharedToggleProps {
    control: Control<LabelValues>
    isVisible: boolean
    isFixed: boolean
}

function SharedToggle({ control, isVisible, isFixed }: SharedToggleProps) {
    if (!isVisible) return null
    if (isFixed) return <FixedKind control={control} />
    return (
        <Toggle
            control={control}
            name="isShared"
            label="For everybody"
            hint="Each member can use it. You cannot change this later."
        />
    )
}

function FixedKind({ control }: { control: Control<LabelValues> }) {
    const { field } = useController({ control, name: 'isShared' })
    const kind = field.value ? 'For everybody' : 'Only for you'
    return (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
            {kind}. You cannot change this after a save.
        </Text>
    )
}

/** The border shows a color that is the same as the background: white in light mode, black in dark mode. */
export function LabelDot({ color }: { color: string }) {
    return (
        <View
            className="size-3.5 rounded-full border border-foreground/40"
            style={{ backgroundColor: color }}
        />
    )
}
