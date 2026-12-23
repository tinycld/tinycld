// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { useSwipeToDismiss } from '@tinycld/core/client/ui/swipe-dismiss'
import { expect, test } from 'vitest'

// Without its mark, a callback runs on the JS thread on native, where the drag is slow or does not run at all. The web
// and the types do not show it. The plugin gives a hash to each function that it makes a worklet of.
test.each(['onUpdate', 'onEnd'] as const)('%s of the swipe is a worklet', name => {
    const { result } = renderHook(() =>
        useSwipeToDismiss({ anchor: 'right', onClose: () => {}, distance: 300 })
    )
    expect(result.current.gesture.handlers[name]).toHaveProperty('__workletHash')
})
