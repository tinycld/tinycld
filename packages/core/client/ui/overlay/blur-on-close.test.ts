// @vitest-environment happy-dom
//
// On native, a press on a button leaves the focus in the field, so the field of a closing overlay must lose it, or the
// keyboard stays open. React Native Web does nothing for this by itself, so a blur here comes from the kit.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MobileDrawer } from '@tinycld/core/client/internal/components/workspace/MobileDrawer'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Fragment, type ReactElement, type ReactNode, useState } from 'react'
import { Platform, TextInput } from 'react-native'
import { Gesture, GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const page = vi.hoisted(() => {
    const listeners = new Set<() => void>()
    return {
        pathname: '/cogs',
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        open: (pathname: string) => {
            page.pathname = pathname
            for (const listener of [...listeners]) listener()
        },
    }
})
vi.mock('@tinycld/core/client/lib/use-url', async () => {
    const { useSyncExternalStore } = await import('react')
    const urlOf = (pathname: string) => ({ pathname, params: {}, href: pathname })
    const readCommitted = () => urlOf(page.pathname)
    return {
        useUrl: () => urlOf(useSyncExternalStore(page.subscribe, () => page.pathname)),
        useReadCommittedUrl: () => readCommitted,
    }
})

type SwipeEnd = Parameters<NonNullable<ReturnType<typeof Gesture.Pan>['handlers']['onEnd']>>[0]
const swipeEnd = (translationX: number) =>
    ({ translationX, translationY: 0, velocityX: 0, velocityY: 0 }) as SwipeEnd

interface PanelProps {
    isOpen: boolean
    onClose: () => void
    children?: ReactNode
}

const dialog = (presentation: 'dialog' | 'sheet', { children, ...props }: PanelProps) =>
    h(Dialog, { title: 'Cog', presentation, ...props }, children)
const popover = (presentation: 'popover' | 'sheet', { onClose, children, isOpen }: PanelProps) =>
    h(Popover, { anchor: { x: 1, y: 1 }, presentation, isOpen, onOpenChange: onClose }, children)

const PANELS = {
    dialog: props => dialog('dialog', props),
    'dialog as a sheet': props => dialog('sheet', props),
    sheet: ({ children, ...props }) => h(Sheet, props, children),
    drawer: ({ children, ...props }) =>
        h(Drawer, props, h(DrawerContent, null, h(DrawerBody, null, children))),
    popover: props => popover('popover', props),
    'popover as a sheet': props => popover('sheet', props),
} satisfies Record<string, (props: PanelProps) => ReactElement>
const ALL = Object.keys(PANELS) as (keyof typeof PANELS)[]

// The native Modal of a popover is a window of its own, and React Native Web keeps the focus in it
const BESIDE_THE_PAGE = ALL.filter(name => name !== 'popover')

const webOS = Platform.OS
/** The fields that lost the focus. `gone` when the field was no longer in the document. */
let blurred: string[] = []

beforeEach(() => {
    blurred = []
    vi.spyOn(TextInput.State, 'blurTextInput').mockImplementation(input => {
        const element = input as unknown as HTMLElement | null
        // The modal of the Drawer closes the keyboard when it opens, also with no focused field
        if (!element) return
        // It takes the focus from the holder too, which holds no key of the user
        if (element.dataset.testid === 'layer-focus-holder') return element.blur()
        blurred.push(element.isConnected ? (element.dataset.testid ?? '') : 'gone')
        element.blur()
    })
})

afterEach(() => {
    cleanup()
    resetLayers()
    vi.restoreAllMocks()
    page.pathname = '/cogs'
    Platform.OS = webOS
})

const field = (testID: string) => h(TextInput, { testID, key: testID })
const focus = (testID: string) => act(() => screen.getByTestId(testID).focus())

const root = (children: ReactNode) =>
    h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, field('page'), children))
    )

function renderOwner(owner: ReactElement) {
    const { rerender } = render(root(owner))
    return { leave: () => rerender(root(null)) }
}

function renderPanel(name: keyof typeof PANELS, { refuses = false } = {}) {
    const control = { close: () => {} }
    function Owner() {
        const [isOpen, setIsOpen] = useState(true)
        control.close = () => {
            if (!refuses) setIsOpen(false)
        }
        return PANELS[name]({ isOpen, onClose: control.close, children: field('inner') })
    }
    const { leave } = renderOwner(h(Owner))
    return { close: () => act(() => control.close()), leave }
}

describe.each(['ios', 'android'] as const)('on %s', os => {
    beforeEach(() => {
        setOS(os)
    })

    test.each(ALL)('a %s takes the focus from its field when it starts to close', name => {
        const { close } = renderPanel(name)
        focus('inner')
        close()
        expect(blurred).toEqual(['inner'])
    })

    test.each(ALL)('a %s takes the focus from its field when its owner goes away', name => {
        const { leave } = renderPanel(name)
        focus('inner')
        leave()
        expect(blurred).toEqual(['inner'])
    })

    // "New group", then Save. Android gives the focus of a removed view to another input, and the keyboard then stays: the
    // blur must come while the field is there. That the keyboard closes is a step in `docs/v1/native-trial.md`.
    test.each(ALL)('a %s that goes away as a drawer opens first takes the focus', name => {
        const layers = (isSaved: boolean) => [
            isSaved
                ? null
                : h(
                      'div',
                      { key: 'form' },
                      PANELS[name]({ isOpen: true, onClose: () => {}, children: field('inner') })
                  ),
            h('div', { key: 'next' }, PANELS.drawer({ isOpen: isSaved, onClose: () => {} })),
        ]
        const { rerender } = render(root(layers(false)))
        focus('inner')
        rerender(root(layers(true)))
        expect(blurred[0]).toBe('inner')
        expect(blurred).not.toContain('gone')
        expect(document.activeElement).not.toBe(screen.getByTestId('page'))
    })

    test('the sidebar of a phone takes the focus from its field when it closes', () => {
        const setOpen = (isOpen: boolean) =>
            act(() => useWorkspaceStore.getState().setDrawerOpen(isOpen))
        renderOwner(h(MobileDrawer, { isVisible: true }, field('inner')))
        setOpen(true)
        focus('inner')
        setOpen(false)
        expect(blurred).toEqual(['inner'])
    })

    test.each(BESIDE_THE_PAGE)('a %s leaves the focus of a field of the page', name => {
        const { close } = renderPanel(name)
        focus('page')
        close()
        expect(blurred).toEqual([])
        expect(document.activeElement).toBe(screen.getByTestId('page'))
    })

    test.each(ALL)('a %s that does not close keeps the focus of its field', name => {
        const { close } = renderPanel(name, { refuses: true })
        focus('inner')
        close()
        expect(blurred).toEqual([])
    })

    test.each(ALL)('a busy %s takes the focus from its field when the user leaves', async name => {
        renderPanel(name, { refuses: true })
        focus('inner')
        act(() => page.open('/gizmos'))
        // React DOM puts the focus back after the commit, and `useHoldNativeFocusOut` then takes it again
        expect(new Set(blurred)).toEqual(new Set(['inner']))
        // A popover does not stay for its owner. On Android it goes one frame later, with that focus.
        if (os === 'android' && name === 'popover')
            await act(() => new Promise<void>(done => requestAnimationFrame(() => done())))
        expect(screen.queryByTestId('inner')).not.toBe(document.activeElement)
    })

    // `onClose` runs at the end of the slide
    test('a drawer takes the focus from its field when it accepts a swipe', async () => {
        const pan = vi.spyOn(Gesture, 'Pan')
        renderPanel('drawer', { refuses: true })
        focus('inner')
        const swipe = (translationX: number) => {
            const { handlers } = pan.mock.results.at(-1)?.value as ReturnType<typeof Gesture.Pan>
            // `runOnJS` calls back in a microtask
            return act(async () => handlers.onEnd?.(swipeEnd(translationX), true))
        }
        await swipe(-20)
        expect(blurred).toEqual([])
        await swipe(-300)
        expect(blurred).toEqual(['inner'])
    })

    test.each(ALL)('a %s leaves the focus of a dialog above it', name => {
        const control = { close: () => {} }
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            control.close = () => setIsOpen(false)
            const props = { isOpen, onClose: control.close, children: field('inner') }
            const above = { isOpen: true, onClose: () => {}, children: field('above') }
            return h(Fragment, null, PANELS[name](props), PANELS.dialog(above))
        }
        renderOwner(h(Owner))
        focus('above')
        act(() => control.close())
        expect(blurred).toEqual([])
    })
})

test.each(
    ALL
)('on web, a %s leaves the focus to the browser and the return to the opener', name => {
    const { close } = renderPanel(name)
    focus('inner')
    close()
    expect(blurred).toEqual([])
})
