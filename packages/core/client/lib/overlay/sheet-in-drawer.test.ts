// @vitest-environment happy-dom

import { OverlayProvider as PortalHost } from '@gluestack-ui/core/overlay/creator'
import { cleanup, render } from '@testing-library/react'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { useSafeAreaInsets } from 'one'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

/**
 * The mobile shape: the `sheet` host nested inside the app content (as
 * MobileLayout mounts it), the root host from OverlayProvider, and gluestack's
 * portal host, which an overlay Drawer renders through. That portal draws
 * after the app content, so a Sheet in the `sheet` host is covered by any
 * open overlay Drawer: a Sheet opened from inside a Drawer must render in the
 * root host instead.
 */
function MobileShell({ children }: { children: ReactNode }) {
    return h(
        OverlayProvider,
        null,
        h(
            PortalHost,
            null,
            h('div', { 'data-testid': 'mobile-content' }, h(OverlayHost, { name: 'sheet' })),
            children
        )
    )
}

function surfaceOf(testID: string) {
    const surface = document.querySelector<HTMLElement>(`[data-testid="${testID}"]`)
    if (!surface) throw new Error(`sheet surface ${testID} not rendered`)
    return surface
}

const sheetRegion = () => {
    const region = document.querySelector<HTMLElement>('[data-testid="mobile-content"]')
    if (!region) throw new Error('sheet host region not rendered')
    return region
}

describe('Sheet inside a Drawer', () => {
    afterEach(() => {
        cleanup()
        resetLayers()
    })

    it('renders a sheet opened inside an overlay drawer in the root host, not the sheet host', () => {
        render(
            h(
                MobileShell,
                null,
                h(
                    Sheet,
                    { isOpen: true, onClose: () => {}, testID: 'page-sheet' },
                    h(Text, null, 'page sheet')
                ),
                h(
                    Drawer,
                    { isOpen: true, onClose: () => {}, anchor: 'right' },
                    h(DrawerBackdrop),
                    h(
                        DrawerContent,
                        null,
                        h(
                            DrawerBody,
                            null,
                            h(Text, null, 'drawer body'),
                            h(
                                Sheet,
                                {
                                    isOpen: true,
                                    onClose: () => {},
                                    side: 'top',
                                    testID: 'drawer-sheet',
                                },
                                h(Text, null, 'drawer sheet')
                            )
                        )
                    )
                )
            )
        )

        // A sheet of the page itself still rests in the mobile content region.
        expect(sheetRegion().contains(surfaceOf('page-sheet'))).toBe(true)
        // The drawer's sheet must not: the drawer's gluestack portal paints
        // over that region and would cover it.
        expect(sheetRegion().contains(surfaceOf('drawer-sheet'))).toBe(false)
    })

    it('renders a sheet that is a sibling of the drawer content in the root host', () => {
        render(
            h(
                MobileShell,
                null,
                h(
                    Drawer,
                    { isOpen: true, onClose: () => {}, anchor: 'right' },
                    h(DrawerBackdrop),
                    h(DrawerContent, null, h(DrawerBody, null, h(Text, null, 'drawer body'))),
                    h(
                        Sheet,
                        { isOpen: true, onClose: () => {}, testID: 'sibling-sheet' },
                        h(Text, null, 'sibling sheet')
                    )
                )
            )
        )

        // The sheet is inside the drawer's portal too, so the drawer paints
        // over the `sheet` host region and would cover it there.
        expect(sheetRegion().contains(surfaceOf('sibling-sheet'))).toBe(false)
    })
})

/**
 * Device insets of a notched phone. Web e2e always reads insets of 0, so the
 * safe-area padding of a sheet that takes the root host is checked only here.
 */
const PHONE_INSETS = { top: 47, right: 0, bottom: 34, left: 0 }

function NotchedShell({ children }: { children: ReactNode }) {
    vi.mocked(useSafeAreaInsets).mockReturnValue(PHONE_INSETS)
    return h(MobileShell, null, children)
}

function DrawerWith({ children }: { children: ReactNode }) {
    return h(
        Drawer,
        { isOpen: true, onClose: () => {}, anchor: 'right' },
        h(DrawerBackdrop),
        h(DrawerContent, null, h(DrawerBody, null, children))
    )
}

/** A style length in px; an unset padding is 0. */
function px(value: string) {
    return value === '' ? 0 : Number.parseFloat(value)
}

/** The Sheet.Footer row: the parent of the content a test puts in it. */
function footerOf(contentTestID: string) {
    const footer = surfaceOf(contentTestID).parentElement
    if (!footer) throw new Error(`footer of ${contentTestID} not rendered`)
    return footer
}

describe('Sheet inside a Drawer: safe-area insets of the root host', () => {
    afterEach(() => {
        cleanup()
        resetLayers()
    })

    it('pads a top sheet inside a drawer by the top inset', () => {
        render(
            h(
                NotchedShell,
                null,
                h(
                    DrawerWith,
                    null,
                    h(
                        Sheet,
                        { isOpen: true, onClose: () => {}, side: 'top', testID: 'top-sheet' },
                        h(Text, null, 'top sheet')
                    )
                )
            )
        )

        expect(px(surfaceOf('top-sheet').style.paddingTop)).toBe(PHONE_INSETS.top)
    })

    it('pads a bottom sheet with no footer inside a drawer by the bottom inset', () => {
        render(
            h(
                NotchedShell,
                null,
                h(
                    DrawerWith,
                    null,
                    h(
                        Sheet,
                        { isOpen: true, onClose: () => {}, testID: 'bottom-sheet' },
                        h(Text, null, 'bottom sheet')
                    )
                )
            )
        )

        // The root host reaches the screen edge, so the last row must clear
        // the home indicator.
        expect(px(surfaceOf('bottom-sheet').style.paddingBottom)).toBe(PHONE_INSETS.bottom)
    })

    it('adds the bottom inset once to a bottom sheet with a footer inside a drawer', () => {
        render(
            h(
                NotchedShell,
                null,
                h(
                    DrawerWith,
                    null,
                    h(
                        Sheet,
                        { isOpen: true, onClose: () => {}, testID: 'footer-sheet' },
                        h(Sheet.Footer, null, h(View, { testID: 'footer-content' }))
                    )
                )
            )
        )

        // The surface clears the home indicator, so the footer keeps only its
        // own 12 px and does not add the inset a second time.
        expect(px(surfaceOf('footer-sheet').style.paddingBottom)).toBe(PHONE_INSETS.bottom)
        expect(px(footerOf('footer-content').style.paddingBottom)).toBe(12)
    })

    it('adds no surface bottom inset to a bottom sheet outside a drawer', () => {
        render(
            h(
                NotchedShell,
                null,
                h(
                    Sheet,
                    { isOpen: true, onClose: () => {}, testID: 'page-sheet' },
                    h(Text, null, 'page sheet')
                )
            )
        )

        // The sheet host already ends above the home indicator (at the tab bar).
        expect(sheetRegion().contains(surfaceOf('page-sheet'))).toBe(true)
        expect(px(surfaceOf('page-sheet').style.paddingBottom)).toBe(0)
    })
})
