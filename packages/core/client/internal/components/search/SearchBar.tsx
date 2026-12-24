import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { Search, X } from 'lucide-react-native'
import type { ReactNode, Ref } from 'react'
import {
    ActivityIndicator,
    Pressable,
    type TextInputInstance,
    type TextInputProps,
    View,
} from 'react-native'

interface SearchBarProps extends TextInputProps {
    inputRef?: Ref<TextInputInstance>
    isBusy: boolean
    onClose: () => void
    /** The chips, before the text. */
    children?: ReactNode
}

/** The line at the top of the search: the chips, the text and the close button. The text has the focus from its mount. */
export function SearchBar({ inputRef, isBusy, onClose, children, ...input }: SearchBarProps) {
    const iconColor = useThemeColor('muted-foreground')
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-row items-center gap-3 border-b border-border px-4 py-1.5">
            <BarIcon isBusy={isBusy} color={iconColor} />
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                {children}
                <PlainInput
                    placeholder="Search everywhere…"
                    {...input}
                    ref={inputRef}
                    autoFocus
                    // The first is for native, the second for React Native Web
                    submitBehavior="submit"
                    blurOnSubmit={false}
                    accessibilityLabel="Search across packages"
                    placeholderTextColor={placeholderColor}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    className="min-w-20 flex-1 text-base text-foreground"
                />
            </View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                className={`items-center justify-center rounded-md p-2 ${touchTarget} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            >
                <X size={16} color={iconColor} />
            </Pressable>
        </View>
    )
}

function BarIcon({ isBusy, color }: { isBusy: boolean; color: string }) {
    const icon = isBusy ? (
        <ActivityIndicator size="small" color={color} />
    ) : (
        <Search size={18} color={color} />
    )
    // One size for both, so that the text does not move. The state is a text too, so a reader needs no name here.
    return (
        <View aria-hidden className="h-5 w-5 items-center justify-center">
            {icon}
        </View>
    )
}
