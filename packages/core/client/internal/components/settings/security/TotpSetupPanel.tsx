import { QrCode } from '@tinycld/core/client/components/settings/security/QrCode'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { TextInput } from '@tinycld/core/client/ui/form'
import { totpCodeSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { Text, View } from 'react-native'

type Props = {
    setup: { secret: string; otpauthUrl: string }
    /** Sends the first code to the server; a rejection shows on the form. */
    onConfirm: (code: string) => Promise<void>
    /** `onConfirm` can end with no result, as after a cancelled proof. The user can then send the form again. */
    isReusable?: boolean
}

// The secret in groups of four, which is how authenticator apps ask for it
// when the user types it in instead of scanning.
function groupSecret(secret: string): string {
    return secret.replace(/(.{4})/g, '$1 ').trim()
}

/** Scan or type the secret, then prove it works with one code. */
export function TotpSetupPanel({ setup, onConfirm, isReusable }: Props) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: totpCodeSchema,
        defaultValues: { code: '' },
        operation: 'turn on two-step verification',
        isReusable,
        save: ({ code }) => onConfirm(code),
    })

    return (
        <View className="gap-3" testID="totp-setup">
            <Text className="text-[13px] text-muted-foreground">
                1. Scan this code with an authenticator app, such as Google Authenticator, 1Password
                or Authy.
            </Text>
            <QrCode value={setup.otpauthUrl} />
            <Text className="text-[13px] text-muted-foreground">
                If you cannot scan it, type this key into the app:
            </Text>
            <Text
                selectable
                testID="totp-secret"
                className="text-center font-mono text-sm text-foreground"
            >
                {groupSecret(setup.secret)}
            </Text>
            <Text className="text-[13px] text-muted-foreground">
                2. Type the 6-digit code the app shows.
            </Text>
            <FormMessage testID="totp-error" text={error} />
            <TextInput
                control={control}
                name="code"
                label="Code"
                testID="totp-confirm-code"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={7}
                onSubmitEditing={submit}
            />
            {/* In the sign-in that requires a second factor, this press signs in */}
            <SubmitButton
                testID="totp-confirm"
                label="Turn on"
                isSignIn
                isBusy={isBusy}
                onPress={submit}
            />
        </View>
    )
}
