import { useSetupFooterStore } from '@tinycld/core/client/internal/lib/stores/setup-footer-store'
import { useEffect, useEffectEvent } from 'react'

interface SetupContinueButtonProps {
    onPress: () => void
    isDisabled?: boolean
    label?: string
    /** Off for a press that saves nothing, such as one that opens the next part of the same step. */
    requiresServer?: boolean
}

/**
 * The button that ends a step of the setup. It draws nothing in its place: the frame draws it in the footer, beside Skip.
 * So each step has it at the same place, and a spec presses it with `continueSetupStep` and no text.
 */
export function SetupContinueButton({
    onPress,
    isDisabled = false,
    label = 'Continue',
    requiresServer = true,
}: SetupContinueButtonProps) {
    const publish = useSetupFooterStore(s => s.publishContinue)
    // A step gives a new function in each render, and the footer must not draw again for each typed letter
    const press = useEffectEvent(onPress)
    useEffect(
        () => publish({ label, onPress: () => press(), isDisabled, requiresServer }),
        [publish, label, isDisabled, requiresServer]
    )
    return null
}
