// @vitest-environment happy-dom

import { OverlayProvider as PortalHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { Menu } from '@tinycld/core/client/ui/menu'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import type { PopoverPresentation } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { type ReactNode, useState } from 'react'
import { BackHandler, Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

/**
 * Escape closes only the topmost layer. A Menu or a Sheet opened inside an
 * overlay Drawer sits above the Drawer, so the first Escape closes it and the
 * Drawer stays open; the next Escape closes the Drawer.
 */
function Shell({ children }: { children: ReactNode }) {
    return h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(PortalHost, null, h(OverlayHost, { name: 'sheet' }), children))
    )
}

function DrawerAround({
    onClose,
    isOpen = true,
    closeOnOverlayClick,
    children,
}: {
    onClose: () => void
    isOpen?: boolean
    closeOnOverlayClick?: boolean
    children?: ReactNode
}) {
    return h(
        Drawer,
        { isOpen, onClose, anchor: 'right', closeOnOverlayClick },
        h(DrawerBackdrop, { testID: 'drawer-backdrop' }),
        h(DrawerContent, null, h(DrawerBody, null, h(Text, null, 'drawer body'), children))
    )
}

function pressEscape() {
    act(() => {
        fireEvent.keyDown(document.body, { key: 'Escape' })
    })
}

function releaseEscape() {
    act(() => {
        document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
    })
}

describe('Escape in a layer inside a Drawer', () => {
    afterEach(() => {
        cleanup()
        resetLayers()
    })

    it.each<PopoverPresentation>([
        'sheet',
        'popover',
    ])('closes only the %s menu, then the drawer on the next Escape', presentation => {
        const closeDrawer = vi.fn()
        const changeMenu = vi.fn()
        const menu = (isOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose: closeDrawer },
                    h(
                        Menu,
                        {
                            isOpen,
                            onOpenChange: changeMenu,
                            anchor: { x: 10, y: 10 },
                            presentation,
                        },
                        h(Menu.Item, { label: 'North', onSelect: () => {} })
                    )
                )
            )
        // The menu opens in a later commit than the drawer, as in the app.
        const { rerender } = render(menu(false))
        rerender(menu(true))

        pressEscape()
        expect(changeMenu).toHaveBeenCalledWith(false)
        expect(closeDrawer).not.toHaveBeenCalled()

        rerender(menu(false))
        pressEscape()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })

    it('closes only a sheet opened inside the drawer, then the drawer on the next Escape', () => {
        const closeDrawer = vi.fn()
        const closeSheet = vi.fn()
        const sheet = (isOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose: closeDrawer },
                    h(
                        Sheet,
                        { isOpen, onClose: closeSheet, testID: 'drawer-sheet' },
                        h(Text, null, 'drawer sheet')
                    )
                )
            )
        const { rerender } = render(sheet(false))
        rerender(sheet(true))

        pressEscape()
        expect(closeSheet).toHaveBeenCalledTimes(1)
        expect(closeDrawer).not.toHaveBeenCalled()

        rerender(sheet(false))
        pressEscape()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })

    it('closes only the menu when the drawer re-renders with a new onClose after the menu opens', () => {
        const closeDrawer = vi.fn()
        const opener: { current: ((open: boolean) => void) | null } = { current: null }
        // The menu closes through state, flushed at once: a browser flushes the
        // discrete keydown update between two document listeners, so the menu's
        // layer is gone before a listener added after the stack's runs. The key
        // is dispatched outside act so this act flushes inside the listener.
        function MenuInDrawer({ onClose }: { onClose: () => void }) {
            const [isOpen, setOpen] = useState(false)
            opener.current = setOpen
            const changeMenu = (open: boolean) => {
                act(() => setOpen(open))
            }
            return h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose },
                    h(
                        Menu,
                        {
                            isOpen,
                            onOpenChange: changeMenu,
                            anchor: { x: 10, y: 10 },
                            presentation: 'popover',
                        },
                        h(Menu.Item, { label: 'North', onSelect: () => {} })
                    )
                )
            )
        }
        const { rerender, queryByText } = render(h(MenuInDrawer, { onClose: () => closeDrawer() }))
        act(() => opener.current?.(true))
        expect(queryByText('North')).not.toBeNull()
        // A new onClose identity after the menu opened: the drawer's effect runs again.
        rerender(h(MenuInDrawer, { onClose: () => closeDrawer() }))

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        expect(queryByText('North')).toBeNull()
        expect(closeDrawer).not.toHaveBeenCalled()

        pressEscape()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })

    // Gluestack's Overlay listens for an Escape keyup on document.body and
    // closes through its onClose; only the layer stack may close the drawer.
    it('keeps the drawer open on an Escape keyup', () => {
        const closeDrawer = vi.fn()
        render(h(Shell, null, h(DrawerAround, { onClose: closeDrawer })))

        releaseEscape()
        expect(closeDrawer).not.toHaveBeenCalled()
    })

    it('keeps the drawer open on the keyup of the Escape that closed a menu in it', () => {
        const closeDrawer = vi.fn()
        const menu = (isOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose: closeDrawer },
                    h(
                        Menu,
                        {
                            isOpen,
                            onOpenChange: open => rerender(menu(open)),
                            anchor: { x: 10, y: 10 },
                            presentation: 'popover',
                        },
                        h(Menu.Item, { label: 'North', onSelect: () => {} })
                    )
                )
            )
        const { rerender, queryByText } = render(menu(false))
        rerender(menu(true))
        expect(queryByText('North')).not.toBeNull()

        pressEscape()
        expect(queryByText('North')).toBeNull()
        releaseEscape()
        expect(closeDrawer).not.toHaveBeenCalled()
    })

    it('closes the drawer, not a layer opened below it', () => {
        const closeDrawer = vi.fn()
        const closeSheet = vi.fn()
        const below = (drawerOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    Sheet,
                    { isOpen: true, onClose: closeSheet, testID: 'below-sheet' },
                    h(Text, null, 'below sheet')
                ),
                h(DrawerAround, { isOpen: drawerOpen, onClose: closeDrawer })
            )
        // The sheet opens first; the drawer opens above it in a later commit.
        const { rerender } = render(below(false))
        rerender(below(true))

        pressEscape()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
        expect(closeSheet).not.toHaveBeenCalled()
    })
})

// A press as a browser delivers it: a pointerdown, then the click of the same
// pointer on the element under it.
function pressBackdrop() {
    const backdrop = document.querySelector<HTMLElement>('[data-testid="drawer-backdrop"]')
    if (!backdrop) throw new Error('drawer backdrop not rendered')
    act(() => {
        fireEvent.pointerDown(backdrop, { pointerId: 1 })
    })
    act(() => {
        backdrop.dispatchEvent(new PointerEvent('click', { pointerId: 1, bubbles: true }))
    })
}

describe('A press on the backdrop of a Drawer', () => {
    afterEach(() => {
        cleanup()
        resetLayers()
    })

    it('closes only a popover menu open in the drawer, then the drawer on the next press', () => {
        const closeDrawer = vi.fn()
        const menu = (isOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose: closeDrawer },
                    h(
                        Menu,
                        {
                            isOpen,
                            onOpenChange: open => rerender(menu(open)),
                            anchor: { x: 10, y: 10 },
                            presentation: 'popover',
                        },
                        h(Menu.Item, { label: 'North', onSelect: () => {} })
                    )
                )
            )
        const { rerender, queryByText } = render(menu(false))
        rerender(menu(true))
        expect(queryByText('North')).not.toBeNull()

        pressBackdrop()
        expect(queryByText('North')).toBeNull()
        expect(closeDrawer).not.toHaveBeenCalled()

        pressBackdrop()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })

    it('closes the drawer by default', () => {
        const closeDrawer = vi.fn()
        render(h(Shell, null, h(DrawerAround, { onClose: closeDrawer })))

        pressBackdrop()
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })

    it('keeps the drawer open when closeOnOverlayClick is false', () => {
        const closeDrawer = vi.fn()
        render(
            h(Shell, null, h(DrawerAround, { onClose: closeDrawer, closeOnOverlayClick: false }))
        )

        pressBackdrop()
        expect(closeDrawer).not.toHaveBeenCalled()
    })
})

type BackListener = Parameters<typeof BackHandler.addEventListener>[1]
const backListeners: BackListener[] = []

// React Native Web has no back button. As on Android, the newest listener comes first, and one that gives true ends it.
vi.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    backListeners.unshift(listener)
    return { remove: () => void backListeners.splice(backListeners.indexOf(listener), 1) }
})

function pressBack(): boolean {
    let isHandled = false
    act(() => {
        isHandled = [...backListeners].some(
            listener => listener({ type: 'hardwareBackPress', timeStamp: 0 }) === true
        )
    })
    return isHandled
}

describe('Android back in a layer inside a Drawer', () => {
    const originalOS = Platform.OS

    beforeEach(() => {
        setOS('android')
    })

    afterEach(() => {
        cleanup()
        resetLayers()
        Platform.OS = originalOS
    })

    it('closes only a sheet opened inside the drawer after the drawer re-renders with a new onClose, then the drawer', () => {
        const closeDrawer = vi.fn()
        const closeSheet = vi.fn()
        // A new onClose identity on every render, as a screen's inline handler.
        const sheet = (isOpen: boolean) =>
            h(
                Shell,
                null,
                h(
                    DrawerAround,
                    { onClose: () => closeDrawer() },
                    h(
                        Sheet,
                        { isOpen, onClose: closeSheet, testID: 'drawer-sheet' },
                        h(Text, null, 'drawer sheet')
                    )
                )
            )
        const { rerender } = render(sheet(false))
        rerender(sheet(true))
        // The drawer re-renders after the sheet opened.
        rerender(sheet(true))

        expect(pressBack()).toBe(true)
        expect(closeSheet).toHaveBeenCalledTimes(1)
        expect(closeDrawer).not.toHaveBeenCalled()

        rerender(sheet(false))
        expect(pressBack()).toBe(true)
        expect(closeDrawer).toHaveBeenCalledTimes(1)
    })
})
