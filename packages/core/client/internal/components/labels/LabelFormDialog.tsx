import {
    type LabelValues,
    labelSchema,
} from '@tinycld/core/client/internal/components/labels/label-schema'
import { useLabelMutations } from '@tinycld/core/client/lib/labels/use-label-mutations'
import type { Label } from '@tinycld/core/client/lib/labels/use-labels'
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
    FormErrorSummary,
    TextInput,
    Toggle,
    useController,
    useForm,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { Text, View } from 'react-native'

interface LabelFormDialogProps {
    title: string
    isOpen: boolean
    onClose: () => void
    /** The label to change. Without it, the dialog makes a new one. */
    label?: Label
}

export function LabelFormDialog({ title, isOpen, onClose, label }: LabelFormDialogProps) {
    return (
        <Dialog isOpen={isOpen} onClose={onClose} title={title}>
            <LabelForm isVisible={isOpen} onClose={onClose} label={label} />
        </Dialog>
    )
}

type LabelFormProps = Pick<LabelFormDialogProps, 'onClose' | 'label'>

// Mounted only while the dialog is open, so each open starts from the saved label
function LabelForm({ isVisible, ...props }: LabelFormProps & { isVisible: boolean }) {
    if (!isVisible) return null
    return <LabelFormFields {...props} />
}

function useLabelForm({ onClose, label }: LabelFormProps) {
    const { control, handleSubmit, setError, getValues, formState } = useForm<LabelValues>({
        resolver: zodResolver(labelSchema),
        defaultValues: {
            name: label?.name ?? '',
            color: label?.color ?? DEFAULT_LABEL_COLOR,
            isShared: false,
        },
    })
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
        if (label) updateLabel.mutate({ id: label.id, ...values }, { onSuccess: onClose })
        else createLabel.mutate({ ...values, isShared }, { onSuccess: onClose })
    })
    const refusal = formState.errors.root?.message
    return { control, refusal, isSaving, save: () => void save() }
}

function LabelFormFields({ onClose, label }: LabelFormProps) {
    const { isAdmin } = useCurrentRole()
    const { control, refusal, isSaving, save } = useLabelForm({ onClose, label })
    return (
        <>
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
                <SharedToggle control={control} isVisible={isAdmin && label === undefined} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={onClose} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={save}
                    isDisabled={isSaving}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </>
    )
}

/** The answer of the server that belongs to no field. Each field shows its own error. */
function Refusal({ message }: { message: string | undefined }) {
    if (message === undefined) return null
    const errors = { root: { type: 'server', message } }
    return <FormErrorSummary errors={errors} title={null} variant="destructive" isEnabled />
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

function SharedToggle({
    control,
    isVisible,
}: {
    control: Control<LabelValues>
    isVisible: boolean
}) {
    if (!isVisible) return null
    return (
        <Toggle
            control={control}
            name="isShared"
            label="For everybody"
            hint="Each member can use it. You cannot change this later."
        />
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
