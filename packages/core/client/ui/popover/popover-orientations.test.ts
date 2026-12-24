// @vitest-environment happy-dom
//
// The native Modal of React Native has only portrait by default, and iOS then turns the whole app to portrait.
import { cleanup, render } from '@testing-library/react'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { type ModalProps, Platform, Text } from 'react-native'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// React Native Web drops the prop
const modal = vi.hoisted(() => ({ orientations: [] as ModalProps['supportedOrientations'] }))
vi.mock('react-native', async importOriginal => ({
    ...(await importOriginal<object>()),
    Modal: ({ supportedOrientations, children }: ModalProps) => {
        modal.orientations = supportedOrientations
        return children
    },
}))

const webOS = Platform.OS

afterEach(() => {
    cleanup()
    resetLayers()
    Platform.OS = webOS
})

test('a popover on native leaves the app in each orientation', () => {
    setOS('ios')
    const props = { isOpen: true, anchor: { x: 1, y: 1 }, presentation: 'popover' } as const
    render(h(OverlayProvider, null, h(Popover, props, h(Text, null, 'content'))))
    expect([...(modal.orientations ?? [])].sort()).toEqual([
        'landscape',
        'landscape-left',
        'landscape-right',
        'portrait',
        'portrait-upside-down',
    ])
})
