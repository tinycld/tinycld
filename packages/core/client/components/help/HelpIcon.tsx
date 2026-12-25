import { noteHelpOpener } from '@tinycld/core/client/internal/lib/layer-opener'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { openHelp } from '@tinycld/core/client/lib/help/open-help'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { HelpCircle } from 'lucide-react-native'
import { useRef } from 'react'
import { Pressable, type ViewInstance } from 'react-native'

// `accent` of the theme is a background, so a link gives the color
const COLORS = { muted: 'muted-foreground', foreground: 'foreground', accent: 'link' } as const

interface HelpIconProps {
    topic: HelpTopicId
    size?: number
    tone?: keyof typeof COLORS
}

/** Opens a help topic in the drawer. Put it beside the title or the control that the topic explains. */
export function HelpIcon({ topic, size = 16, tone = 'muted' }: HelpIconProps) {
    const color = useThemeColor(COLORS[tone])
    // 44 px for a finger
    const padding = useCoarsePointer() ? 'p-3.5' : 'p-1.5'
    const button = useRef<ViewInstance>(null)
    const open = () => {
        openHelp(topic)
        // After the call, which forgets an older one
        noteHelpOpener(button)
    }
    return (
        <Pressable
            ref={button}
            accessibilityRole="button"
            accessibilityLabel="Open help"
            onPress={open}
            className={`rounded-md ${padding} hover:bg-foreground/10 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <HelpCircle size={size} color={color} />
        </Pressable>
    )
}
