import { type Control, type FieldValues, type Path, TextInput } from '@tinycld/core/client/ui/form'
import { PASSWORD_MIN_LENGTH } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import type { Ref } from 'react'
import type { TextInputInstance } from 'react-native'

interface NewPasswordFieldsProps<T extends FieldValues> {
    control: Control<T>
    label?: string
    /** Locks the fields. Not in a form that gives the focus back to a field while it is busy. */
    isBusy?: boolean
    autoFocus?: boolean
    /** The first field. */
    inputRef?: Ref<TextInputInstance>
    onSubmit: () => void
}

/** The two fields of a new password, in a form whose schema has `password` and `confirmPassword`. */
export function NewPasswordFields<T extends { password: string; confirmPassword: string }>({
    control,
    label = 'Password',
    isBusy = false,
    autoFocus,
    inputRef,
    onSubmit,
}: NewPasswordFieldsProps<T>) {
    const shared = {
        control,
        secureTextEntry: true,
        autoCapitalize: 'none',
        autoComplete: 'new-password',
        textContentType: 'newPassword',
        editable: !isBusy,
    } as const
    return (
        <>
            <TextInput
                {...shared}
                name={'password' as Path<T>}
                label={label}
                placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                autoFocus={autoFocus}
                inputRef={inputRef}
            />
            <TextInput
                {...shared}
                name={'confirmPassword' as Path<T>}
                label="Confirm password"
                placeholder="Type the password again"
                onSubmitEditing={onSubmit}
            />
        </>
    )
}
