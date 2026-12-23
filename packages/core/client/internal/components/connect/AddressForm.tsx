import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { openCurrentServer } from '@tinycld/core/client/internal/lib/open-current-server'
import { connectToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { TextInput, z } from '@tinycld/core/client/ui/form'
import { View } from 'react-native'

// `connectToServer` knows what an address is, and gives the text for a wrong one
const addressSchema = z.object({ address: z.string().trim().min(1, 'Enter a server address') })

export function AddressForm({ brandName }: { brandName: string }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: addressSchema,
        defaultValues: { address: '' },
        operation: 'connect to a server',
        save: ({ address }) => connectToServer(address),
        onSaved: openCurrentServer,
        // A browser can show this page again, as it was, with its Back button
        isReusable: true,
    })
    return (
        <View>
            <FormMessage testID="connect-error" text={error} />
            <TextInput
                control={control}
                name="address"
                testID="server-address"
                label="Server address"
                placeholder="https://cloud.example.com"
                hint={`Where the ${brandName} server runs. With no protocol, https:// is used.`}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="url"
                keyboardType="url"
                textContentType="URL"
                editable={!isBusy}
                onSubmitEditing={submit}
            />
            <SubmitButton
                testID="connect-submit"
                label="Connect"
                isBusy={isBusy}
                onPress={submit}
            />
        </View>
    )
}
