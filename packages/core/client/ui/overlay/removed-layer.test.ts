// @vitest-environment happy-dom
//
// On Android, the views of a removed layer can go before its blur arrives, and Android then gives the focus to another
// input. So the content of a layer goes in a later task there (`afterBlur`). Only a device can show the order of the two.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayHost, OverlayPortal, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { type ReactNode, StrictMode } from 'react'
import { Platform, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const motion = vi.hoisted(() => ({ isReduced: false }))
vi.mock('react-native-reanimated', async importOriginal => ({
    ...(await importOriginal<typeof import('react-native-reanimated')>()),
    useReducedMotion: () => motion.isReduced,
}))

const noop = () => {}
const webOS = Platform.OS
const { width, height } = useWindowSizeStore.getState()

// The frames are the test's: all else, a microtask, an effect and a state from an effect, runs as usual
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
})

afterEach(() => {
    cleanup()
    resetLayers()
    vi.useRealTimers()
    motion.isReduced = false
    useWindowSizeStore.setState({ width, height })
    Platform.OS = webOS
})

const field = h(TextInput, { testID: 'inner' })
const drawer = (isOpen: boolean) =>
    h(Drawer, { isOpen, onClose: noop }, h(DrawerContent, null, field))
const LAYERS = {
    dialog: isOpen =>
        h(Dialog, { isOpen, onClose: noop, title: 'Cog', presentation: 'dialog' }, field),
    sheet: isOpen => h(Sheet, { isOpen, onClose: noop }, field),
    popover: isOpen =>
        h(
            Popover,
            { anchor: { x: 1, y: 1 }, isOpen, onOpenChange: noop, presentation: 'popover' },
            field
        ),
    drawer,
    // As the help drawer
    'drawer in a host': isOpen =>
        isOpen ? h(OverlayPortal, null, h(DrawerHost, null, drawer(true))) : null,
} satisfies Record<string, (isOpen: boolean) => ReactNode>
type LayerName = keyof typeof LAYERS
const ALL = Object.keys(LAYERS) as LayerName[]
/** The blur of the inner drawer comes when the outer host lets it go. */
const FRAMES = { 'drawer in a host': 2 } as Partial<Record<LayerName, number>>

const root = (...children: ReactNode[]) =>
    h(GestureHandlerRootView, null, h(OverlayProvider, null, h(DrawerHost, null, ...children)))
const nextFrame = () => act(async () => void vi.advanceTimersToNextFrame())
/** All that React and the promises do with no frame. */
const endOfTask = () => act(async () => {})
const isThere = () => screen.queryByTestId('inner') !== null

async function expectToGoAfterFrames(count: number) {
    await endOfTask()
    for (let frame = 0; frame < count; frame++) {
        expect(isThere()).toBe(true)
        await nextFrame()
    }
    expect(isThere()).toBe(false)
}

describe.each(ALL)('on android, the owner removes a whole %s in one commit', name => {
    test('its content does not go in the same task', async () => {
        setOS('android')
        const { rerender } = render(root(LAYERS[name](true)))
        await endOfTask()
        expect(isThere()).toBe(true)

        rerender(root(null))
        await expectToGoAfterFrames(FRAMES[name] ?? 1)
    })

    test('and puts one with another key in its place', async () => {
        setOS('android')
        const keyed = (key: string) => root(h('div', { key }, LAYERS[name](true)))
        const { rerender } = render(keyed('a'))
        await endOfTask()
        const first = screen.getByTestId('inner')

        rerender(keyed('b'))
        await endOfTask()
        expect(first.isConnected).toBe(true)
        expect(screen.getAllByTestId('inner')).toHaveLength(2)
        for (let frame = 0; frame < (FRAMES[name] ?? 1); frame++) await nextFrame()
        expect(first.isConnected).toBe(false)
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
    })
})

describe('on android, a layer closes', () => {
    // A sheet slides out with its content
    test.each(
        ALL.filter(name => name !== 'sheet')
    )('the content of a %s does not go in the same task', async name => {
        setOS('android')
        const { rerender } = render(root(LAYERS[name](true)))
        await endOfTask()
        rerender(root(LAYERS[name](false)))
        await expectToGoAfterFrames(FRAMES[name] ?? 1)
    })

    test('the content of a sheet with reduced motion does not go in the same task', async () => {
        setOS('android')
        motion.isReduced = true
        const { rerender } = render(root(LAYERS.sheet(true)))
        await endOfTask()
        rerender(root(LAYERS.sheet(false)))
        await expectToGoAfterFrames(1)
    })

    test('a field that the owner of a sheet takes away with the close goes after its blur', async () => {
        setOS('android')
        const page = (isOpen: boolean) =>
            root(h(Sheet, { isOpen, onClose: noop }, isOpen ? field : null))
        const { rerender } = render(page(true))
        await endOfTask()
        rerender(page(false))
        await expectToGoAfterFrames(1)
    })
})

describe('a prompt on a phone', () => {
    const prompt = (isOpen: boolean) =>
        root(
            h(PromptDialog, {
                isOpen,
                onClose: noop,
                onSubmit: noop,
                title: 'Rename',
                defaultValue: 'Cog',
            })
        )
    const input = () => screen.queryByLabelText<HTMLInputElement>('Rename', { selector: 'input' })

    async function openAndType() {
        useWindowSizeStore.setState({ width: 390, height: 844 })
        const { rerender } = render(prompt(true))
        await endOfTask()
        const first = input()
        if (!first) throw new Error('the prompt has no field')
        fireEvent.change(first, { target: { value: 'typed' } })
        expect(input()?.value).toBe('typed')
        return { first, rerender }
    }

    test('on android, its field goes after its blur, and before the end of the slide', async () => {
        setOS('android')
        const { first, rerender } = await openAndType()
        rerender(prompt(false))
        await endOfTask()
        expect(first.isConnected).toBe(true)
        await nextFrame()
        expect(first.isConnected).toBe(false)
    })

    test.each([
        'android',
        'ios',
    ] as const)('on %s, an open directly after the close starts from the first text', async os => {
        setOS(os)
        const { rerender } = await openAndType()
        rerender(prompt(false))
        rerender(prompt(true))
        await endOfTask()
        expect(input()?.value).toBe('Cog')
        await nextFrame()
        expect(input()?.value).toBe('Cog')
    })
})

test.each([
    'dialog',
    'sheet',
    'popover',
    'drawer',
] as const)('on ios, the content of a removed %s goes at once', name => {
    setOS('ios')
    const { rerender } = render(root(LAYERS[name](true)))
    expect(isThere()).toBe(true)
    rerender(root(null))
    expect(isThere()).toBe(false)
})

describe('on android, an open layer keeps its content', () => {
    test.each(ALL)('of a %s that React mounts two times', async name => {
        setOS('android')
        render(h(StrictMode, null, root(LAYERS[name](true))))
        await nextFrame()
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
    })

    test('of a sheet whose host goes away', async () => {
        setOS('android')
        const page = (hasFrame: boolean) =>
            root(
                h('div', { key: 'frame' }, hasFrame ? h(OverlayHost, { name: 'sheet' }) : null),
                h('div', { key: 'layer' }, LAYERS.sheet(true))
            )
        const { rerender } = render(page(true))
        rerender(page(false))
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
        await nextFrame()
        expect(screen.getAllByTestId('inner')).toHaveLength(1)
    })
})
