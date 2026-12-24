// @vitest-environment happy-dom
//
// A centered dialog above the soft keyboard. A document of a test has no layout, so the test gives the size of the host.
import { FerrobaseProvider } from '@ferrobase/client/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { PaletteContent } from '@tinycld/core/client/internal/components/search/PaletteContent'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Dialog, type DialogProps } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { useSafeAreaInsets } from 'one'
import { type ComponentProps, useState } from 'react'
import { AccessibilityInfo, Keyboard, Platform, Text, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

type Listener = (event: { endCoordinates: { screenY: number }; duration: number }) => void

const webOS = Platform.OS
const webWidth = useWindowSizeStore.getState().width
// The content of a dialog can listen to the same event
const listeners = new Set<{ name: string; listener: Listener }>()
// An iPhone on its side: the keyboard leaves 200 of the 402
const HOST = { x: 0, y: 0, width: 874, height: 402 }
const KEYBOARD_TOP = 200

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        ...HOST,
        left: 0,
        top: 0,
        right: HOST.width,
        bottom: HOST.height,
        toJSON: () => HOST,
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HOST.height)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(HOST.width)
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
        const entry = { name, listener }
        listeners.add(entry)
        return { remove: () => listeners.delete(entry) }
    }) as unknown as typeof Keyboard.addListener)
})

afterEach(() => {
    cleanup()
    resetLayers()
    listeners.clear()
    vi.restoreAllMocks()
    vi.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, right: 0, bottom: 0, left: 0 })
    useWindowSizeStore.setState({ width: webWidth })
    Platform.OS = webOS
})

function openDialog({ children, ...props }: Partial<DialogProps> = {}) {
    const dialog = h(
        Dialog,
        {
            isOpen: true,
            onClose: () => {},
            title: 'Cog',
            presentation: 'dialog',
            testID: 'dialog',
            ...props,
        },
        children ?? h(Text, null, 'content')
    )
    render(h(GestureHandlerRootView, null, h(OverlayProvider, null, dialog)))
}

/** The content of the search on a phone, with no package to search. */
function FullSearch() {
    const session = { userId: 'ada', connection: {} } as ComponentProps<
        typeof FerrobaseProvider
    >['value']
    const [queryClient] = useState(() => new QueryClient())
    return h(
        QueryClientProvider,
        { client: queryClient },
        h(FerrobaseProvider, { value: session }, h(PaletteContent, { packages: [], isFull: true }))
    )
}

const maxHeight = () => screen.getByTestId('dialog').style.maxHeight

const lift = () => {
    const { transform } = screen.getByTestId('dialog').style
    const [, y] = /^translateY\((.+)px\)$/.exec(transform) ?? []
    if (y === undefined) throw new Error(`no lift in "${transform}"`)
    return Number.parseFloat(y)
}

/** React Native Web gives the place of a view one task later. */
async function moveKeyboard(name: string, screenY: number) {
    await act(async () => {
        for (const entry of [...listeners]) {
            if (entry.name === name) entry.listener({ endCoordinates: { screenY }, duration: 0 })
        }
        await new Promise(resolve => setTimeout(resolve, 10))
    })
}

describe.each([
    ['ios', 'keyboardWillShow', 'keyboardWillHide'],
    ['android', 'keyboardDidShow', 'keyboardDidHide'],
] as const)('on %s', (os, shows, hides) => {
    beforeEach(() => {
        setOS(os)
        // React Native Web does not have it
        Object.assign(AccessibilityInfo, { announceForAccessibilityWithOptions: () => {} })
    })

    test('a centered dialog is not higher than the room above the keyboard', async () => {
        openDialog()
        expect(maxHeight()).toBe('')
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(maxHeight()).toBe('200px')
        await moveKeyboard(hides, HOST.height)
        expect(maxHeight()).toBe('')
    })

    test('it stays below the status bar', async () => {
        vi.mocked(useSafeAreaInsets).mockReturnValue({ top: 30, right: 0, bottom: 0, left: 0 })
        openDialog()
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(maxHeight()).toBe('170px')
    })

    test('a centered dialog rises by half of the keyboard, and comes back', async () => {
        openDialog()
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(lift()).toBe(-(HOST.height - KEYBOARD_TOP) / 2)
        await moveKeyboard(hides, HOST.height)
        expect(lift()).toBeCloseTo(0)
    })

    test('a dialog at the top ends above the keyboard, and does not rise', async () => {
        openDialog({ placement: 'top' })
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(lift()).toBeCloseTo(0)
        // The free part above it is 6% of the window, which is 768 px high in a unit test
        expect(Number.parseFloat(maxHeight())).toBeCloseTo(KEYBOARD_TOP - 768 * 0.06)
    })

    // Gboard leaves about 120 of 411 on its side. A test has no layout, so this shows only which parts are there
    test.each([
        'dialog',
        'sheet',
    ] as const)('a %s gives a small room to its fields', async presentation => {
        const body = [
            h(TextInput, { key: 'field', testID: 'field' }),
            h(Dialog.Footer, { key: 'footer' }, h(Dialog.CancelButton, { onPress: () => {} })),
        ]
        openDialog({ presentation, description: 'About cogs', children: body })
        const field = screen.getByTestId('field')
        const heading = () => screen.queryByText('Cog')
        expect(heading()).not.toBeNull()
        expect(screen.queryByText('About cogs')).not.toBeNull()

        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(heading()).not.toBeNull()
        expect(screen.queryByText('About cogs')).toBeNull()

        await moveKeyboard(shows, 120)
        expect(heading()).toBeNull()
        expect(screen.getByRole('dialog', { name: 'Cog' })).not.toBeNull()
        expect(screen.queryByText('Cancel')).not.toBeNull()

        await moveKeyboard(hides, HOST.height)
        expect(heading()).not.toBeNull()
        expect(screen.queryByText('About cogs')).not.toBeNull()
        // Another element would lose the typed text and the focus
        expect(screen.getByTestId('field')).toBe(field)
    })

    // The window of a test is as wide as a tablet, so the free part below the dialog is a padding of its host
    test('a `full` dialog ends above the keyboard, or else above the lower inset', async () => {
        vi.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, right: 0, bottom: 21, left: 0 })
        openDialog({ size: 'full' })
        const below = () => screen.getByTestId('dialog').parentElement?.style.paddingBottom
        expect(below()).toBe('21px')
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(below()).toBe(`${HOST.height - KEYBOARD_TOP}px`)
        expect(screen.getByTestId('dialog').style.transform).toBe('')
        await moveKeyboard(shows, HOST.height - 10)
        expect(below()).toBe('21px')
        await moveKeyboard(hides, HOST.height)
        expect(below()).toBe('21px')
    })

    test('the content of a `full` dialog on a phone ends above the keyboard', async () => {
        vi.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, right: 0, bottom: 21, left: 0 })
        useWindowSizeStore.setState({ width: 390 })
        openDialog({ size: 'full' })
        const below = () => screen.getByTestId('dialog').style.paddingBottom
        expect(below()).toBe('21px')
        await moveKeyboard(shows, KEYBOARD_TOP)
        expect(below()).toBe(`${HOST.height - KEYBOARD_TOP}px`)
        await moveKeyboard(hides, HOST.height)
        expect(below()).toBe('21px')
    })

    // The room is a padding of the dialog on a phone, and of the box around it on a tablet
    test.each([
        ['phone', 390],
        ['tablet', 1024],
    ])('in the full-screen search on a %s, only one box makes room for the keyboard', async (device, width) => {
        useWindowSizeStore.setState({ width })
        openDialog({ size: 'full', header: null, children: h(FullSearch) })
        expect(screen.getByLabelText('Results')).not.toBeNull()
        await moveKeyboard(shows, KEYBOARD_TOP)
        const room = `${HOST.height - KEYBOARD_TOP}px`
        const padded = [...document.querySelectorAll<HTMLElement>('*')].filter(
            element => element.style.paddingBottom === room
        )
        const dialog = screen.getByTestId('dialog')
        expect(padded).toEqual([device === 'phone' ? dialog : dialog.parentElement])
    })

    // The title row is away in a tiny room, and its button "Close" with it
    test.each([
        'sm',
        'full',
    ] as const)('a dialog of size %s has one "Close" in each room', async size => {
        openDialog({ size })
        const close = () => screen.getAllByRole('button', { name: 'Close' })
        const isInDialog = () => close()[0].closest('[role="dialog"]') !== null
        for (const top of [HOST.height, KEYBOARD_TOP, 120]) {
            await moveKeyboard(shows, top)
            expect(close()).toHaveLength(1)
        }
        expect(isInDialog()).toBe(false)
        await moveKeyboard(hides, HOST.height)
        expect(close()).toHaveLength(1)
        expect(isInDialog()).toBe(true)
    })

    test.each([
        { header: null },
        { hasCloseButton: false },
    ])('a dialog with no "Close" of the kit gets none in a tiny room: %o', async props => {
        openDialog(props)
        await moveKeyboard(shows, 120)
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    })
})

test('on web, a dialog does not listen to a keyboard', () => {
    openDialog()
    expect(listeners.size).toBe(0)
})
