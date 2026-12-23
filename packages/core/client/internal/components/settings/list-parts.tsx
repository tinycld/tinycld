// The parts that the settings screens with a list have in common.
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { FormErrorSummary } from '@tinycld/core/client/ui/form'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { type LucideIcon, Search } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

/** The one sentence that shows in place of a list. */
export function ListMessage({ text }: { text: string }) {
    return <Text className="py-6 text-center text-base text-muted-foreground">{text}</Text>
}

/** In the row of a user who cannot sign in. */
export function DisabledMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Disabled</Text>
}

/** The answer of the server that belongs to no field. Each field shows its own error. */
export function Refusal({ message }: { message: string | undefined }) {
    if (message === undefined) return null
    const errors = { root: { type: 'server', message } }
    return <FormErrorSummary errors={errors} title={null} variant="destructive" isEnabled />
}

interface SearchFieldProps {
    inputRef?: Ref<TextInputInstance>
    label: string
    placeholder?: string
    value: string
    onChange: (value: string) => void
    autoFocus?: boolean
}

export function SearchField(props: SearchFieldProps) {
    const { inputRef, label, placeholder = label, value, onChange, autoFocus } = props
    const iconColor = useThemeColor('muted-foreground')
    const placeholderColor = useThemeColor('field-placeholder')
    return (
        <View className="min-h-11 flex-row items-center gap-2 rounded-lg border border-border bg-background px-3 web:focus-within:ring-2 web:focus-within:ring-inset web:focus-within:ring-ring">
            <Search size={16} color={iconColor} />
            <PlainInput
                ref={inputRef}
                value={value}
                onChangeText={onChange}
                accessibilityLabel={label}
                placeholder={placeholder}
                placeholderTextColor={placeholderColor}
                autoFocus={autoFocus}
                autoCapitalize="none"
                autoCorrect={false}
                className="min-w-0 flex-1 text-base text-foreground"
            />
        </View>
    )
}

interface RowActionProps {
    ref?: Ref<ViewInstance>
    label: string
    icon: LucideIcon
    onPress: () => void
}

/** An icon button at the end of a row. `label` has the name of the row. */
export function RowAction({ ref, label, icon: Icon, onPress }: RowActionProps) {
    const color = useThemeColor('muted-foreground')
    // 44 px for a finger
    const padding = useCoarsePointer() ? 'p-3.5' : 'p-2.5'
    return (
        <Pressable
            ref={ref}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            className={`rounded-md ${padding} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Icon size={16} color={color} />
        </Pressable>
    )
}
