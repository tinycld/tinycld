import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Eye, EyeOff } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable } from 'react-native'

// A secret field hides its text until the person asks to see it, so they can
// check what they typed before they submit.
export function usePasswordReveal(isSecret: boolean) {
    const [isRevealed, setIsRevealed] = useState(false)
    return {
        isSecret,
        isRevealed,
        secureTextEntry: isSecret && !isRevealed,
        toggle: () => setIsRevealed(value => !value),
    }
}

export function PasswordRevealButton({
    reveal,
    testID,
}: {
    reveal: ReturnType<typeof usePasswordReveal>
    testID?: string
}) {
    const iconColor = useThemeColor('muted-foreground')
    if (!reveal.isSecret) return null
    const Icon = reveal.isRevealed ? EyeOff : Eye
    return (
        <Pressable
            onPress={reveal.toggle}
            accessibilityRole="button"
            // One label with a pressed state, so a screen reader says "Show
            // password, pressed" rather than a label that changes under it.
            accessibilityLabel="Show password"
            {...pressedA11y(reveal.isRevealed)}
            testID={testID}
            hitSlop={8}
            className="absolute right-2 top-0 bottom-0 justify-center px-1"
        >
            <Icon size={18} color={iconColor} />
        </Pressable>
    )
}
