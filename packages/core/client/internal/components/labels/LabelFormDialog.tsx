import {
    type LabelValues,
    labelSchema,
} from '@tinycld/core/client/internal/components/labels/label-schema'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useSaveLabel } from '@tinycld/core/client/internal/lib/labels/label-writes'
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
    FieldNote,
    TextInput,
    Toggle,
    useController,
} from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { useId } from 'react'
import { Text, View } from 'react-native'

interface LabelFormDialogProps {
    title: string
    isOpen: boolean
    onClose: () => void
    /** The label to change. Without it, the dialog makes a new one. */
    labelId?: string
    /** The row of `labelId` as it is now, and not a copy from the opening. Undefined when it is gone. */
    stored?: Label
    /** Gets the id of a new label after the save, before `onClose`. */
    onCreated?: (id: string) => void
    /** See `onRestoreFocus` of `Dialog`. */
    onRestoreFocus?: () => void
}

/** Give it a new `key` for each open: the form then starts from the saved label. */
export function LabelFormDialog(props: LabelFormDialogProps) {
    const { title, isOpen, onClose, labelId, onRestoreFocus } = props
    const { isAdmin } = useCurrentRole()
    const { control, refusal, isSaving, isMaybeSaved, save } = useLabelForm(props)
    // A refusal shows in the form, so the form stays until the answer
    const close = () => {
        if (!isSaving) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title={title} onRestoreFocus={onRestoreFocus}>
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
                    isVisible={isAdmin && labelId === undefined}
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

const NEW_LABEL: LabelValues = { name: '', color: DEFAULT_LABEL_COLOR, isShared: false }

/** The values of the row. The switch is only for a new label. */
const valuesOf = ({ name, color }: Label): LabelValues => ({ name, color, isShared: false })

function useLabelForm({ onClose, labelId, stored, onCreated }: LabelFormDialogProps) {
    const isNew = labelId === undefined
    const live = useLiveForm<LabelValues>({
        schema: labelSchema,
        name: labelId ?? 'new',
        values: isNew ? NEW_LABEL : stored && valuesOf(stored),
        operation: isNew ? 'labels.create' : 'labels.update',
        collection: 'core/labels',
        rootMessage: true,
    })
    const record = useNewRecordId()
    const saveLabel = useSaveLabel({
        labelId,
        record,
        defaults: NEW_LABEL,
        onSuccess: (id, changes) => {
            const { isClean } = live.markSaved(changes)
            // The user can have typed more during the save. For a new label, a second save would make another one
            if (!isClean && !isNew) return
            if (isNew) onCreated?.(id)
            onClose()
        },
        onError: live.onError,
    })
    const isSaving = saveLabel.isPending || live.isReading
    // The button disables itself; this also stops the Enter key
    const canSave = useWritesAvailable().available && !isSaving
    const saveChanges = async () => {
        const changes = await live.changes()
        if (changes) saveLabel.mutate(changes)
    }
    return {
        control: live.form.control,
        refusal: live.form.formState.errors.root?.message,
        isSaving,
        isMaybeSaved: record.isMaybeSaved,
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}

const COLOR_NAMES = COLOR_PALETTE.map(({ hex, label }) => ({ value: hex, label }))

function ColorField({ control }: { control: Control<LabelValues> }) {
    const { field } = useController({ control, name: 'color' })
    // The ring of the swatch alone is hard to see, and a screen reader does not say it
    const name = COLOR_PALETTE.find(({ hex }) => hex === field.value)?.label ?? 'Other'
    const noteId = useId()
    return (
        <View role="group" aria-label="Color" aria-describedby={noteId} className="gap-1.5">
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
            <FieldNote
                control={control}
                name="color"
                id={noteId}
                kind="select"
                options={COLOR_NAMES}
            />
        </View>
    )
}

interface SharedToggleProps {
    control: Control<LabelValues>
    isVisible: boolean
    /** The server can have the label, and there it stays shared or personal. */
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
