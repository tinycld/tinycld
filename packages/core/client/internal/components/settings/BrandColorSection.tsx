import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    type BrandingSectionProps,
    useBrandingForm,
} from '@tinycld/core/client/internal/lib/use-branding-form'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ColorPickerGrid } from '@tinycld/core/client/ui/color-picker'
import { FormErrorSummary, TextInput } from '@tinycld/core/client/ui/form'
import { brandColorSchema, swatchColor } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { DEFAULT_BRAND_COLOR } from '@tinycld/core/shared/lib/branding'
import { Text, View } from 'react-native'

const ABOUT =
    'The color of the heading, the lines and the table header in documents that the apps make, such as PDF files. Leave it empty to use the default.'

/** The color of the documents of the organization. */
export function BrandColorSection(props: BrandingSectionProps) {
    const form = useBrandingForm('brand_color', brandColorSchema, props)
    const preview = swatchColor(form.text)
    // The palette has upper case, and the server stores lower case
    const selected = form.text.trim().toUpperCase()
    return (
        <SettingsGroup title="Brand color">
            <View className="gap-3 p-4">
                <Text className="text-sm text-muted-foreground">{ABOUT}</Text>
                <FormErrorSummary errors={form.rootErrors} title={null} isEnabled />
                <TextInput
                    control={form.control}
                    name="brand_color"
                    label="Color"
                    placeholder={DEFAULT_BRAND_COLOR}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onValueChange={form.clearRefusal}
                    onSubmitEditing={form.submit}
                    testID="brand-color-input"
                    addon={<Preview color={preview} />}
                />
                {/* Above the swatches, so that a keyboard user does not pass each of them to save a typed color */}
                <ServerActionButton
                    testID="brand-color-save"
                    accessibilityLabel="Save the color"
                    isDisabled={!form.canSave}
                    onPress={form.submit}
                    className="self-start"
                >
                    <ButtonText>Save</ButtonText>
                </ServerActionButton>
                <ColorPickerGrid
                    selected={selected}
                    onSelect={form.setText}
                    showClear
                    clearLabel="Use default"
                />
            </View>
        </SettingsGroup>
    )
}

function Preview({ color }: { color: string }) {
    return (
        <View
            testID="brand-color-swatch"
            className="h-9 w-9 rounded-lg border border-border"
            style={{ backgroundColor: color }}
        />
    )
}
