import { type Control, type Path, TextInput } from '@tinycld/core/client/ui/form'
import type { Ref } from 'react'
import type { TextInputInstance } from 'react-native'

interface CodeInputProps<T extends Record<string, unknown>> {
    control: Control<T>
    onSubmit: () => void
    onValueChange?: (text: string) => void
    autoFocus?: boolean
    inputRef?: Ref<TextInputInstance>
}

/** The code of the authenticator app, in a form whose schema has `code` of `totpCodeSchema`. */
export function TotpCodeInput<T extends { code: string }>({
    onSubmit,
    ...props
}: CodeInputProps<T>) {
    return (
        <TextInput
            {...props}
            name={'code' as Path<T>}
            testID="mfa-code"
            label="Code from your authenticator app"
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={7}
            onSubmitEditing={onSubmit}
        />
    )
}

/** A recovery code, in a form whose schema has `recoveryCode` of `recoveryCodeSchema`. */
export function RecoveryCodeInput<T extends { recoveryCode: string }>({
    onSubmit,
    ...props
}: CodeInputProps<T>) {
    return (
        <TextInput
            {...props}
            name={'recoveryCode' as Path<T>}
            testID="mfa-recovery-code"
            label="Recovery code"
            hint="Each recovery code works one time."
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onSubmit}
        />
    )
}
