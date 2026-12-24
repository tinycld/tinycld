// @vitest-environment happy-dom
//
// The foot of a drawer has the place of the home indicator or its own margin, and not the two together.
import { OverlayProvider as PortalHost } from '@gluestack-ui/core/overlay/creator'
import { cleanup, render, screen } from '@testing-library/react'
import { Drawer, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { useSafeAreaInsets } from 'one'
import { Text } from 'react-native'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const NONE = { top: 0, right: 0, bottom: 0, left: 0 }

afterEach(() => {
    cleanup()
    resetLayers()
    vi.mocked(useSafeAreaInsets).mockReturnValue(NONE)
})

test.each([
    ['with a home indicator', 34, '34px'],
    ['without one', 0, '24px'],
])('the foot of a drawer %s', (_name, bottom, padding) => {
    vi.mocked(useSafeAreaInsets).mockReturnValue({ ...NONE, bottom })
    const content = h(DrawerContent, { testID: 'panel' }, h(Text, null, 'content'))
    const drawer = h(Drawer, { isOpen: true, onClose: () => {}, anchor: 'right' }, content)
    render(h(OverlayProvider, null, h(PortalHost, null, drawer)))
    expect(screen.getByTestId('panel').style.paddingBottom).toBe(padding)
})
