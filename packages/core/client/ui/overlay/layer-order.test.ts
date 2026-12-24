// @vitest-environment happy-dom
//
// On a phone, a surface that opens is above the one that is open, also when nothing declares it there, and Escape or the
// back button closes it first. `overlay-order.spec.ts` presses a real one in a browser.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Menu } from '@tinycld/core/client/ui/menu'
import { OverlayHost, OverlayProvider, useIsSheetHostInUse } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { type ReactElement, type ReactNode, useEffect } from 'react'
import { BackHandler, Platform, Text, TextInput, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const webOS = Platform.OS
const webSize = useWindowSizeStore.getState()

beforeEach(() => {
    useWindowSizeStore.setState({ width: 390, height: 844 })
})

afterEach(() => {
    cleanup()
    resetLayers()
    vi.restoreAllMocks()
    useWindowSizeStore.setState(webSize)
    Platform.OS = webOS
})

interface SurfaceProps {
    isOpen: boolean
    onClose: () => void
    children?: ReactNode
}

const AT_POINT = { anchor: { x: 1, y: 1 } }
const dialog = (presentation: 'dialog' | 'auto', { children, ...props }: SurfaceProps) =>
    h(Dialog, { title: 'Cog', presentation, ...props }, children)
const popover = (presentation: 'popover' | 'auto', { onClose, children, isOpen }: SurfaceProps) =>
    h(Popover, { ...AT_POINT, presentation, isOpen, onOpenChange: onClose }, children)
const menu = (presentation: 'popover' | 'auto', { onClose, children, isOpen }: SurfaceProps) =>
    h(Menu, { ...AT_POINT, presentation, isOpen, onOpenChange: onClose }, children)

const SURFACES = {
    'centered dialog': props => dialog('dialog', props),
    'dialog as a sheet': props => dialog('auto', props),
    sheet: ({ children, ...props }) => h(Sheet, props, children),
    drawer: ({ children, ...props }) =>
        h(Drawer, props, h(DrawerContent, null, h(DrawerBody, null, children))),
    popover: props => popover('popover', props),
    'popover as a sheet': props => popover('auto', props),
    menu: props => menu('popover', props),
    'menu as a sheet': props => menu('auto', props),
} satisfies Record<string, (props: SurfaceProps) => ReactElement>

type SurfaceName = keyof typeof SURFACES
const ALL = Object.keys(SURFACES) as SurfaceName[]
/** On native, they have a window of their own, which is above all hosts. */
const IN_A_WINDOW: SurfaceName[] = ['popover', 'menu']
const UPPER = ALL.filter(name => name !== 'drawer')

const pairs = (lowers: SurfaceName[], uppers: SurfaceName[]) =>
    lowers.flatMap(lower => uppers.map(upper => [upper, lower] as const))

/** The frame of a phone: the `sheet` host is in the page, below the drawers and the root host. */
function phone(overlays: ReactNode) {
    const page = h(View, { testID: 'frame', key: 'frame' }, h(OverlayHost, { name: 'sheet' }))
    return h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, page, overlays))
    )
}

/** Where a browser paints the surface: the frame is below the portal of the drawers, and the root host is above it. */
function paintLevel(element: HTMLElement) {
    if (screen.getByTestId('frame').contains(element)) return 0
    for (let at: HTMLElement | null = element; at; at = at.parentElement) {
        if (at.style.zIndex === '9999' && at.style.position === 'fixed') return 2
    }
    return 1
}

function isAbove(upperID: string, lowerID: string) {
    const upper = screen.getByTestId(upperID)
    const lower = screen.getByTestId(lowerID)
    const levels = paintLevel(upper) - paintLevel(lower)
    if (levels !== 0) return levels > 0
    return (lower.compareDocumentPosition(upper) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

/** Opens `lower`, and then `upper` in its content or beside it. */
function openBoth(upper: SurfaceName, lower: SurfaceName, isInside: boolean) {
    const open = { upper: false, lower: true }
    const close = vi.fn((which: keyof typeof open) => {
        open[which] = false
    })
    const content = (name: string) => h(Text, { testID: name, key: name }, name)
    const root = () => {
        const upperSurface = SURFACES[upper]({
            isOpen: open.upper,
            onClose: () => close('upper'),
            children: content('upper'),
        })
        const inside = h(View, { key: 'inside' }, content('lower'), isInside ? upperSurface : null)
        const lowerSurface = SURFACES[lower]({
            isOpen: open.lower,
            onClose: () => close('lower'),
            children: inside,
        })
        return phone(h(View, null, lowerSurface, isInside ? null : upperSurface))
    }
    const { rerender } = render(root())
    open.upper = true
    rerender(root())
    /** Presses the key, and renders what the owner answers. */
    const press = (key: () => void) => {
        act(key)
        rerender(root())
        return close.mock.calls.map(([which]) => which)
    }
    return { press }
}

const escapeKey = () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

/** The backdrop of the surface around the element, or the element itself in a surface that has none. */
function backdropOf(testID: string) {
    const element = screen.getByTestId(testID)
    let at = element.closest('[role="dialog"]')
    // The detector of the swipe is around a sheet
    while (at && !at.previousElementSibling) at = at.parentElement
    return at?.previousElementSibling?.querySelector('[tabindex]:empty') ?? element
}

describe.each([
    ['in its content', true],
    ['beside it', false],
])('on web, a surface that opens %s', (_place, isInside) => {
    test.each(pairs(ALL, UPPER))('%s is above a %s, and closes first', (upper, lower) => {
        const { press } = openBoth(upper, lower, isInside)
        expect(isAbove('upper', 'lower')).toBe(true)
        expect(press(escapeKey)).toEqual(['upper'])
        expect(press(escapeKey)).toEqual(['upper', 'lower'])
    })

    test.each(
        pairs(ALL, UPPER)
    )('a press beside a %s above a %s closes only it', (upper, lower) => {
        const { press } = openBoth(upper, lower, isInside)
        // A popover has no backdrop, so the press arrives at the surface below
        const target = IN_A_WINDOW.includes(upper) ? backdropOf('lower') : backdropOf('upper')
        const pressTarget = () => {
            fireEvent.pointerDown(target)
            fireEvent.click(target)
        }
        expect(press(pressTarget)).toEqual(['upper'])
    })
})

describe('on Android, a surface', () => {
    type Listener = Parameters<typeof BackHandler.addEventListener>[1]
    type Press = Parameters<Listener>[0]
    let listeners: Listener[] = []
    beforeEach(() => {
        setOS('android')
        listeners = []
        vi.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
            listeners.push(listener)
            return {
                remove: () => {
                    listeners = listeners.filter(other => other !== listener)
                },
            }
        })
    })
    /** As React Native: the last listener first, until one takes the press. */
    const back = () => {
        const press = {} as Press
        listeners.toReversed().some(listener => listener(press) === true)
    }
    const inAHost = (names: SurfaceName[]) => names.filter(name => !IN_A_WINDOW.includes(name))

    test.each(
        [true, false].flatMap(isInside =>
            pairs(inAHost(ALL), inAHost(UPPER)).map(pair => [...pair, isInside] as const)
        )
    )('%s is above a %s, and closes first (in its content: %s)', (upper, lower, isInside) => {
        const { press } = openBoth(upper, lower, isInside)
        expect(screen.getByTestId('upper').closest('[aria-hidden="true"]')).toBeNull()
        expect(screen.getByTestId('lower').closest('[aria-hidden="true"]')).not.toBeNull()
        expect(isAbove('upper', 'lower')).toBe(true)
        expect(press(back)).toEqual(['upper'])
        expect(press(back)).toEqual(['upper', 'lower'])
    })
})

// The dialog leaves the page in the same moment, so the sheet rests on the tab bar as each other one
test('a sheet that opens as a centered dialog closes is in the page', () => {
    const root = (isSheet: boolean) =>
        phone(
            h(
                View,
                null,
                SURFACES['centered dialog']({ isOpen: !isSheet, onClose: () => {} }),
                SURFACES.sheet({
                    isOpen: isSheet,
                    onClose: () => {},
                    children: h(Text, { testID: 'upper' }, 'upper'),
                })
            )
        )
    const { rerender } = render(root(false))
    rerender(root(true))
    expect(screen.getByTestId('frame').contains(screen.getByTestId('upper'))).toBe(true)
})

describe.each(['web', 'android'] as const)('on %s, the content of a sheet', os => {
    const mounts = { count: 0 }
    function Content() {
        useEffect(() => {
            mounts.count += 1
        }, [])
        return h(TextInput, { testID: 'field' })
    }
    /** The host of the sheets is there only on a phone, or while a sheet is in it, as in the app. */
    function PhoneHost() {
        const isMobile = useWindowSizeStore(state => state.width < 768)
        const isInUse = useIsSheetHostInUse()
        return isMobile || isInUse ? h(OverlayHost, { name: 'sheet' }) : null
    }
    const turn = (width: number, height: number) =>
        act(() => useWindowSizeStore.setState({ width, height }))

    beforeEach(() => {
        mounts.count = 0
        setOS(os)
    })

    test.each([
        ['alone', false],
        ['above a centered dialog', true],
    ])('mounts one time %s, and stays at a turn of the phone', (_place, isDialogOpen) => {
        const root = (isOpen: boolean) =>
            h(
                GestureHandlerRootView,
                null,
                h(
                    OverlayProvider,
                    null,
                    h(View, { testID: 'frame' }, h(PhoneHost)),
                    SURFACES['centered dialog']({ isOpen: isDialogOpen, onClose: () => {} }),
                    SURFACES.sheet({ isOpen, onClose: () => {}, children: h(Content) })
                )
            )
        const { rerender } = render(root(false))
        rerender(root(true))
        const field = screen.getByTestId('field')
        expect(screen.getByTestId('frame').contains(field)).toBe(!isDialogOpen)
        expect(mounts.count).toBe(1)
        turn(844, 390)
        expect(screen.getByTestId('field')).toBe(field)
        turn(390, 844)
        expect(screen.getByTestId('field')).toBe(field)
        expect(mounts.count).toBe(1)
    })
})

test('the next open of a sheet chooses its host again, and mounts its content one time', async () => {
    const places: boolean[] = []
    function Content() {
        useEffect(() => {
            places.push(screen.getByTestId('frame').contains(screen.getByTestId('upper')))
        }, [])
        return h(Text, { testID: 'upper' }, 'upper')
    }
    const root = (isDialogOpen: boolean, isOpen: boolean) =>
        phone(
            h(
                View,
                null,
                SURFACES['centered dialog']({ isOpen: isDialogOpen, onClose: () => {} }),
                SURFACES.sheet({ isOpen, onClose: () => {}, children: h(Content) })
            )
        )
    const { rerender } = render(root(true, true))
    rerender(root(false, false))
    await vi.waitFor(() => expect(screen.queryByTestId('upper')).toBeNull())
    places.length = 0
    rerender(root(false, true))
    expect(places).toEqual([true])
    rerender(root(false, false))
    await vi.waitFor(() => expect(screen.queryByTestId('upper')).toBeNull())
    rerender(root(true, false))
    rerender(root(true, true))
    expect(places).toEqual([true, false])
})

// A limit, and not a wish: the effects of the inner one run first, so it is the older one. `docs/overlays.md` says to open
// the outer one first.
test('a sheet that opens in the same render as the dialog around it is below it', () => {
    const asked: string[] = []
    const root = (isOpen: boolean) => {
        const sheet = SURFACES.sheet({
            isOpen: true,
            onClose: () => asked.push('upper'),
            children: h(Text, { testID: 'upper' }, 'upper'),
        })
        const lower = h(Text, { testID: 'lower' }, 'lower')
        return phone(
            SURFACES['centered dialog']({
                isOpen,
                onClose: () => asked.push('lower'),
                children: h(View, null, lower, sheet),
            })
        )
    }
    const { rerender } = render(root(false))
    rerender(root(true))
    expect(isAbove('upper', 'lower')).toBe(false)
    act(escapeKey)
    expect(asked).toEqual(['lower'])
})

test('a sheet keeps its place when the dialog below it closes', () => {
    const root = (isDialogOpen: boolean, isSheetOpen: boolean) =>
        phone(
            h(
                View,
                null,
                SURFACES['centered dialog']({ isOpen: isDialogOpen, onClose: () => {} }),
                SURFACES.sheet({
                    isOpen: isSheetOpen,
                    onClose: () => {},
                    children: h(Text, { testID: 'upper' }, 'upper'),
                })
            )
        )
    const { rerender } = render(root(true, false))
    rerender(root(true, true))
    const upper = screen.getByTestId('upper')
    rerender(root(false, true))
    expect(screen.getByTestId('upper')).toBe(upper)
})
