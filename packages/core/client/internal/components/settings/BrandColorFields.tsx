import { ColorPickerGrid } from '@tinycld/core/client/ui/color-picker'
import { type Control, type FieldValues, type Path, TextInput } from '@tinycld/core/client/ui/form'
import { swatchColor } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { DEFAULT_BRAND_COLOR } from '@tinycld/core/shared/lib/branding'
import type { ReactNode } from 'react'
import { View } from 'react-native'

const ABOUT =
    'The color of the heading, the lines and the table header in documents that the apps make, such as PDF files. Leave it empty to use the default.'

interface BrandColorFieldsProps<Values extends FieldValues> {
    control: Control<Values>
    name: Path<Values>
    label: string
    /** The typed text of the field. */
    text: string
    /** A press on a swatch. */
    onSelect: (color: string) => void
    onValueChange?: () => void
    onSubmit: () => void
    /** An error of the form that no field shows. */
    summary?: ReactNode
    /** A button of the form. Above the swatches, so that a keyboard user does not pass each of them to save a typed color. */
    button?: ReactNode
}

/** The brand color as a text and as swatches, for a form that has it as a field. */
export function BrandColorFields<Values extends FieldValues>(props: BrandColorFieldsProps<Values>) {
    const { control, name, label, text, onSelect, onValueChange, onSubmit } = props
    return (
        <View className="gap-3">
            {props.summary}
            <TextInput
                control={control}
                name={name}
                label={label}
                hint={ABOUT}
                placeholder={DEFAULT_BRAND_COLOR}
                autoCapitalize="none"
                autoCorrect={false}
                onValueChange={onValueChange}
                onSubmitEditing={onSubmit}
                testID="brand-color-input"
                addon={<Preview color={swatchColor(text)} />}
            />
            {props.button}
            <ColorPickerGrid
                // The palette has upper case, and the server stores lower case
                selected={text.trim().toUpperCase()}
                onSelect={onSelect}
                showClear
                clearLabel="Use default"
            />
        </View>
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
