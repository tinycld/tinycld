import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    type LimitRow,
    useLimitForm,
} from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import {
    type Shortcut,
    useRegisterShortcut,
    useShortcutScope,
} from '@tinycld/core/client/lib/shortcuts'
import { NumberInput } from '@tinycld/core/client/ui/form'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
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

const INVALID_TEXT =
    'The stored limit is not valid, and the apps cannot store new files. Enter a limit, or leave the field empty for no limit, and save.'

/** Mount it when the stored limit is known: on a desktop, the field takes the focus at the start. */
export function LimitForm(props: LimitRow) {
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
