import { Tooltip } from '@tinycld/core/client/components/Tooltip'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import type { LucideIcon } from 'lucide-react-native'
import type { Ref } from 'react'
import type { ViewInstance } from 'react-native'

interface ToolbarButtonProps {
    icon: LucideIcon
    /** The name for a screen reader, and the tooltip of a button with no text. */
    label: string
    /** A shorter tooltip, for the button at the edge: the dialog cuts off a long one. */
    tooltip?: string
    /** Shows the label beside the icon, but not on a phone: the name of the file needs the place. */
    hasText?: boolean
    isDisabled?: boolean
    /** A menu gives this one and `ref` to its trigger. */
    onPress?: () => void
    ref?: Ref<ViewInstance>
}

/** A button in the toolbar of the preview. */
export function ToolbarButton({
    icon,
    label,
    tooltip = label,
    hasText,
    isDisabled,
    onPress,
    ref,
}: ToolbarButtonProps) {
    const touchTarget = useTouchTarget()
    const isTextShown = useBreakpoint() !== 'mobile' && hasText === true
    return (
        // Below: the toolbar is at the top edge of the dialog, which cuts what is above it
        <Tooltip label={tooltip} position="below" isVisible={!isTextShown}>
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={ref as Ref<never>}
                variant={isTextShown ? 'outline' : 'ghost'}
                size={isTextShown ? 'sm' : 'icon'}
                className={`px-2 ${touchTarget}`}
                accessibilityLabel={label}
                isDisabled={isDisabled}
                onPress={onPress}
            >
                <ButtonIcon as={icon} />
                <ButtonLabel isVisible={isTextShown} text={label} />
            </Button>
        </Tooltip>
    )
}

function ButtonLabel({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return <ButtonText>{text}</ButtonText>
}
