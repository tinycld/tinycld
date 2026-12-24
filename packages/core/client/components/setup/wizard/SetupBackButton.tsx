import { useSetupFooterStore } from '@tinycld/core/client/internal/lib/stores/setup-footer-store'
import { useEffect, useEffectEvent } from 'react'

interface SetupBackButtonProps {
    onPress: () => void
    /** Off on the first part. */
    isVisible?: boolean
}

/** Back, for a step that has parts of its own. The frame draws it in the footer, beside Continue. */
export function SetupBackButton({ onPress, isVisible = true }: SetupBackButtonProps) {
    const publish = useSetupFooterStore(s => s.publishBack)
    const press = useEffectEvent(onPress)
    useEffect(() => {
        if (isVisible) return publish({ onPress: () => press() })
    }, [publish, isVisible])
    return null
}
