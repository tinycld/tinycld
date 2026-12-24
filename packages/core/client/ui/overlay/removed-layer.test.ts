// @vitest-environment happy-dom
//
// On Android, the views of a removed layer can go before its blur arrives, and Android then gives the focus to another
// input. So the content of a layer stays one frame more there. Only a device can show the order of the two.
import { act, cleanup, render, screen } from '@testing-library/react'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { type ReactNode, StrictMode } from 'react'
import { Platform, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, describe, expect, test } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const noop = () => {}
const webOS = Platform.OS

afterEach(() => {
    cleanup()
    resetLayers()
    Platform.OS = webOS
})

const field = h(TextInput, { testID: 'inner' })
const LAYERS = {
    dialog: h(Dialog, { isOpen: true, onClose: noop, title: 'Cog', presentation: 'dialog' }, field),
    sheet: h(Sheet, { isOpen: true, onClose: noop }, field),
}
const ALL = Object.keys(LAYERS) as (keyof typeof LAYERS)[]

const root = (...children: ReactNode[]) =>
    h(GestureHandlerRootView, null, h(OverlayProvider, null, ...children))
const nextFrame = () => act(() => new Promise<void>(done => requestAnimationFrame(() => done())))

test.each(ALL)('on android, the content of a removed %s goes one frame later', async name => {
    setOS('android')
    const { rerender } = render(root(LAYERS[name]))
    rerender(root(null))
    expect(screen.queryByTestId('inner')).not.toBeNull()
    await nextFrame()
    expect(screen.queryByTestId('inner')).toBeNull()
})

test.each(ALL)('on ios, the content of a removed %s goes at once', name => {
    setOS('ios')
    const { rerender } = render(root(LAYERS[name]))
    rerender(root(null))
    expect(screen.queryByTestId('inner')).toBeNull()
})

describe('on android, an open layer keeps its content', () => {
    test.each(ALL)('of a %s that React mounts two times', async name => {
        setOS('android')
        render(h(StrictMode, null, root(LAYERS[name])))
        await nextFrame()
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
    })

    test('of a sheet whose host goes away', async () => {
        setOS('android')
        const page = (hasFrame: boolean) =>
            root(
                h('div', { key: 'frame' }, hasFrame ? h(OverlayHost, { name: 'sheet' }) : null),
                h('div', { key: 'layer' }, LAYERS.sheet)
            )
        const { rerender } = render(page(true))
        rerender(page(false))
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
        await nextFrame()
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
    })
})
