// @vitest-environment happy-dom
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Drawer, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { useState } from 'react'
import { Platform, Text } from 'react-native'
import { Gesture, GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const webOS = Platform.OS

beforeEach(() => {
    setOS('ios')
})

afterEach(() => {
    cleanup()
    resetLayers()
    vi.restoreAllMocks()
    Platform.OS = webOS
})

type SwipeEnd = Parameters<NonNullable<ReturnType<typeof Gesture.Pan>['handlers']['onEnd']>>[0]

function renderDrawer({ refuses }: { refuses: boolean }) {
    const pan = vi.spyOn(Gesture, 'Pan')
    const onClose = vi.fn()
    function Owner() {
        const [isOpen, setIsOpen] = useState(true)
        const close = () => {
            onClose()
            if (!refuses) setIsOpen(false)
        }
        const content = h(DrawerContent, { testID: 'panel' }, h(Text, null, 'panel'))
        return h(Drawer, { isOpen, onClose: close, anchor: 'right' }, content)
    }
    const app = h(OverlayProvider, null, h(DrawerHost, null, h(Owner)))
    render(h(GestureHandlerRootView, null, app))
    const swipeAway = () => {
        const { handlers } = pan.mock.results.at(-1)?.value as ReturnType<typeof Gesture.Pan>
        const end = { translationX: 300, translationY: 0, velocityX: 0, velocityY: 0 } as SwipeEnd
        return act(async () => handlers.onEnd?.(end, true))
    }
    return { onClose, swipeAway }
}

const SLIDE = { timeout: 5000 }
/** How far the panel is from its place. */
function offset() {
    const { transform } = screen.getByTestId('panel').style
    return Number(/translateX\((-?[\d.]+)px\)/.exec(transform)?.[1] ?? 0)
}

test('a drawer comes back when its owner refuses a swipe', async () => {
    const { onClose, swipeAway } = renderDrawer({ refuses: true })
    await swipeAway()
    await vi.waitFor(() => expect(offset()).toBeGreaterThan(100), SLIDE)
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce(), SLIDE)
    await vi.waitFor(() => expect(offset()).toBe(0), SLIDE)
})

test('a drawer that closes after a swipe is gone', async () => {
    const { onClose, swipeAway } = renderDrawer({ refuses: false })
    await swipeAway()
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce(), SLIDE)
    await vi.waitFor(() => expect(screen.queryByTestId('panel')).toBeNull(), SLIDE)
})
