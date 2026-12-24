import { BrandColorFields } from '@tinycld/core/client/internal/components/settings/BrandColorFields'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    type BrandingSectionProps,
    useBrandingForm,
} from '@tinycld/core/client/internal/lib/use-branding-form'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormErrorSummary } from '@tinycld/core/client/ui/form'
import { brandColorSchema } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { View } from 'react-native'

/** The color of the documents of the organization. */
export function BrandColorSection(props: BrandingSectionProps) {
    const form = useBrandingForm('brand_color', brandColorSchema, props)
    const save = (
        <ServerActionButton
            testID="brand-color-save"
            accessibilityLabel="Save the color"
            isDisabled={!form.canSave}
            onPress={form.submit}
            className="self-start"
        >
            <ButtonText>Save</ButtonText>
        </ServerActionButton>
    )
    return (
        <SettingsGroup title="Brand color">
            <View className="p-4">
                <BrandColorFields
                    control={form.control}
                    name="brand_color"
                    label="Color"
                    text={form.text}
                    onSelect={form.setText}
                    onValueChange={form.clearRefusal}
                    onSubmit={form.submit}
                    summary={<FormErrorSummary errors={form.rootErrors} title={null} isEnabled />}
                    button={save}
                />
            </View>
        </SettingsGroup>
    )
}
