import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    type BrandingSectionProps,
    useBrandingForm,
} from '@tinycld/core/client/internal/lib/use-branding-form'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormErrorSummary, TextInput } from '@tinycld/core/client/ui/form'
import { orgNameSchema } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { View } from 'react-native'

/** The name of the organization. */
export function OrgNameSection(props: BrandingSectionProps) {
    const form = useBrandingForm('name', orgNameSchema, props)
    const { control, canSave, rootErrors, clearRefusal, submit } = form
    return (
        <SettingsGroup title="Name">
            <View className="p-4">
                <FormErrorSummary
                    testID="org-name-error"
                    errors={rootErrors}
                    title={null}
                    isEnabled
                />
                <TextInput
                    control={control}
                    name="name"
                    label="Name of the organization"
                    hint="Shows in the titles of the pages and on the sign-in page."
                    autoCorrect={false}
                    onValueChange={clearRefusal}
                    onSubmitEditing={submit}
                    testID="org-name-input"
                />
                <ServerActionButton
                    testID="org-name-save"
                    accessibilityLabel="Save the name"
                    isDisabled={!canSave}
                    onPress={submit}
                    className="self-start"
                >
                    <ButtonText>Save</ButtonText>
                </ServerActionButton>
            </View>
        </SettingsGroup>
    )
}
