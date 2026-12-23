import { type Control, type FieldValues, type Path, TextInput } from '@tinycld/core/client/ui/form'
import { PASSWORD_MIN_LENGTH } from '@tinycld/core/shared/internal/lib/sign-in-schemas'

interface NewPasswordFieldsProps<T extends FieldValues> {
    control: Control<T>
    label?: string
    isBusy: boolean
    onSubmit: () => void
}

/** The two fields of a new password, in a form whose schema has `password` and `confirmPassword`. */
export function NewPasswordFields<T extends { password: string; confirmPassword: string }>({
    control,
    label = 'Password',
    isBusy,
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
