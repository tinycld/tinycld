import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useSaveStorageLimit } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import {
    type Shortcut,
    useRegisterShortcut,
    useShortcutScope,
} from '@tinycld/core/client/lib/shortcuts'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { NumberInput, useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import {
    limitToValues,
    storageLimitSchema,
    valuesToLimit,
} from '@tinycld/core/shared/internal/lib/quota/storage-form'
import { View } from 'react-native'

const SAVE_KEYS: ButtonShortcut = {
    keys: '$mod+s',
    scope: 'compose',
    allowInInputs: true,
    group: 'Storage',
}

/** With nothing to save, the browser would open its dialog that saves the page. */
const HOLD_SAVE_KEYS: Shortcut = {
    ...SAVE_KEYS,
    id: 'core.storage.hold-save',
    description: 'Nothing to save',
    isUnlisted: true,
    run: () => {},
}

interface LimitFormProps {
    /** The stored limit in bytes, 0 is "no limit". */
    limit: number
    /** The row that holds the limit, when there is one. */
    rowId: string | undefined
    /** The row holds something that is not a limit. A save repairs it. */
    isInvalid: boolean
}

const INVALID_TEXT =
    'The stored limit is not valid, and the apps cannot store new files. Enter a limit, or leave the field empty for no limit, and save.'

/** Mount it when the stored limit is known: on a desktop, the field takes the focus at the start. */
export function LimitForm(props: LimitFormProps) {
    const { control, refusal, isSaving, canSave, save } = useLimitForm(props)
    const invalidText = props.isInvalid ? INVALID_TEXT : undefined
    const scopeOwner = useShortcutScope('compose')
    useRegisterShortcut(canSave ? null : HOLD_SAVE_KEYS, scopeOwner)
    const isTouch = useCoarsePointer()
    // 44 px for a finger
    const size = isTouch ? 'min-h-11' : ''
    // On a phone and on a tablet, the keyboard would cover the lists
    const isMobile = useBreakpoint() === 'mobile'
    return (
        <View className="p-4">
            <Refusal message={invalidText} />
            <Refusal message={refusal} />
            <NumberInput
                control={control}
                name="value"
                label="Limit (GB)"
                hint="Leave it empty, or enter 0, for no limit."
                placeholder="No limit"
                min={0}
                allowDecimal
                autoFocus={!isMobile && !isTouch}
                keepFocusOnSubmit
                disabled={isSaving}
                onSubmitEditing={save}
            />
            <ShortcutButton
                label={isSaving ? 'Saving…' : 'Save Limit'}
                shortcut={SAVE_KEYS}
                scopeOwner={scopeOwner}
                onPress={save}
                isDisabled={!canSave}
                serverAction
                className={`self-start ${size}`}
            />
        </View>
    )
}

function useLimitForm({ limit, rowId, isInvalid }: LimitFormProps) {
    const { control, handleSubmit, reset, setError, getValues, formState } = useForm({
        mode: 'onChange',
        resolver: zodResolver(storageLimitSchema),
        // The field follows the limit that another admin saves, but a text that the user typed stays. The same is
        // necessary for a refused save: the stored limit shows the new value until the answer comes.
        values: limitToValues(limit),
        resetOptions: { keepDirtyValues: true, keepDirty: true, keepErrors: true },
    })
    const saveLimit = useSaveStorageLimit(rowId, { setError, getValues })
    const isSaving = saveLimit.isPending
    const { available } = useWritesAvailable()
    // Two decimals do not hold each number of bytes. So a value that the user did not change is not written. An invalid
    // one shows as an empty field, and to save that is a repair.
    const canSave = (formState.isDirty || isInvalid) && !isSaving && available
    const save = handleSubmit(values => {
        if (!canSave) return
        const newLimit = valuesToLimit(values)
        // `reset` also takes the `resetOptions`, which would keep the typed text as a change
        const showSaved = () =>
            reset(limitToValues(newLimit), { keepDirtyValues: false, keepDirty: false })
        // "0" in an empty field
        if (newLimit === limit && !isInvalid) showSaved()
        else saveLimit.mutate(newLimit, { onSuccess: showSaved })
    })
    const refusal = formState.errors.root?.message
    return { control, refusal, isSaving, canSave, save: () => void save() }
}
