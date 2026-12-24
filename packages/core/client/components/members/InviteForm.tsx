import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { useInviteMember } from '@tinycld/core/client/lib/members/use-invite-member'
import { RadioInput, TextInput } from '@tinycld/core/client/ui/form'
import { useRef } from 'react'
import type { TextInputInstance } from 'react-native'

interface InviteFormProps {
    form: ReturnType<typeof useInviteMember>
    /** Off for a form on a page whose heading takes the focus. */
    hasAutoFocus?: boolean
}

/** The fields of `useInviteMember`. The caller has the button that sends them. */
export function InviteForm({ form, hasAutoFocus = true }: InviteFormProps) {
    const { control, error, roles, send } = form
    const emailInput = useRef<TextInputInstance>(null)
    return (
        <>
            <Refusal message={error ?? undefined} />
            <TextInput
                control={control}
                name="name"
                testID="invite-name"
                label="Name (optional)"
                autoFocus={hasAutoFocus}
                autoCapitalize="words"
                autoCorrect={false}
                // The name of another person, and not of the user of this device
                autoComplete="off"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => emailInput.current?.focus()}
            />
            <TextInput
                control={control}
                name="email"
                testID="invite-email"
                label="Email"
                hint="The person signs in with this address."
                inputRef={emailInput}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                keyboardType="email-address"
                returnKeyType="send"
                onSubmitEditing={send}
            />
            <RadioInput control={control} name="role" label="Role" options={roles} />
        </>
    )
}
