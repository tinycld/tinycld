// @vitest-environment happy-dom
//
// The content of a sheet stays clear of the camera of a phone on its side.
import { act, cleanup, render, screen } from '@testing-library/react'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { useSafeAreaInsets } from 'one'
import { Text } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const NONE = { top: 0, right: 0, bottom: 0, left: 0 }
const webSize = useWindowSizeStore.getState()

beforeEach(() => {
    vi.mocked(useSafeAreaInsets).mockReturnValue({ ...NONE, left: 59, right: 40 })
})

afterEach(() => {
    cleanup()
    resetLayers()
    vi.mocked(useSafeAreaInsets).mockReturnValue(NONE)
    act(() => useWindowSizeStore.setState(webSize))
})

function paddingOfSheet(host: 'root' | 'sheet') {
    const frame = host === 'sheet' ? h(OverlayHost, { name: 'sheet' }) : null
    const sheet = h(
        Sheet,
        { isOpen: true, onClose: () => {}, testID: 'sheet' },
        h(Text, null, 'content')
    )
    render(h(OverlayProvider, null, frame, sheet))
    const { paddingLeft, paddingRight } = screen.getByTestId('sheet').style
    return [paddingLeft, paddingRight]
}

test('a sheet in the root host has the insets of both sides', () => {
    expect(paddingOfSheet('root')).toEqual(['59px', '40px'])
})

// A phone that turned below an open sheet: the rail is at the left edge of the screen, and takes that inset
test('a sheet beside the rail has only the inset of the right side', () => {
    useWindowSizeStore.setState({ width: 844, height: 390 })
    expect(paddingOfSheet('sheet')).toEqual(['0px', '40px'])
})

test('a sheet in the frame of a phone has the insets of both sides', () => {
    useWindowSizeStore.setState({ width: 667, height: 375 })
    expect(paddingOfSheet('sheet')).toEqual(['59px', '40px'])
})
