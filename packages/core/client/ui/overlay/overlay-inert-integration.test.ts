// @vitest-environment happy-dom

import { render } from '@testing-library/react'
import { OverlayHost, OverlayPortal, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers, useOverlayLayer } from '@tinycld/core/client/ui/overlay/layer-stack'
// Directly, not through the barrel — the same path the real consumers use, so
// this test exercises the import shape that ships.
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { Text, View } from 'react-native'
import { afterEach, describe, expect, it } from 'vitest'
import { h } from '../../../../../tests/element'

/**
 * The inert boundary must contain the app subtree ONLY.
 *
 * Everything that is meant to sit ON TOP of a modal has to stay interactive
 * while it is open: every overlay host (including the `sheet` host, which is
 * deliberately nested deep inside the app content so a bottom sheet rests on
 * the mobile tab bar), and every always-on-top surface that renders in place
 * rather than through a host — the toast renderer and the connection notice.
 *
 * A toast raised by a dialog's own save is the case that motivated this: it
 * had a dead Dismiss and Undo and was invisible to a screen reader, at exactly
 * the moment it had something to say.
 */

afterEach(() => {
    resetLayers()
})

// react-native-web renders testID as a lowercase `testid` attribute, which
// Testing Library's getByTestId does not look for.
function byTestId(container: HTMLElement, id: string): Element {
    const node = container.querySelector(`[data-testid="${id}"]`)
    if (!node) throw new Error(`no element with testid="${id}"`)
    return node
}

function hasInertAncestor(node: Element | null): boolean {
    let cur: Element | null = node
    while (cur) {
        if (cur.hasAttribute?.('inert')) return true
        cur = cur.parentElement
    }
    return false
}

// A modal layer that portals into the named host, exactly as Dialog and Sheet
// do. Portalling is the point: a surface rendered in place IS app content and
// should be inert — only what lands in a host is on top of the modal.
function ModalLayer({ host, testID }: { host: 'root' | 'sheet'; testID: string }) {
    useOverlayLayer({
        isOpen: true,
        nodes: () => [],
        onDismiss: () => {},
        dismissOnOutside: false,
        isModal: true,
    })
    return h(OverlayPortal, { host }, h(View, { testID }, h(Text, null, 'surface')))
}

// Stands in for ToastRenderer / ConnectionIndicator: renders in place, exempt.
function InPlaceSurface({ testID }: { testID: string }) {
    const ref = useInertExempt()
    return h(View, { ref, testID }, h(Text, null, 'toast'))
}

describe('the inert boundary', () => {
    it('holds the app out while keeping every host and in-place surface live', () => {
        const { container } = render(
            h(
                OverlayProvider,
                null,
                h(
                    View,
                    { testID: 'app-root' },
                    h(View, { testID: 'package-tabs' }, h(Text, null, 'app content')),
                    h(OverlayHost, { name: 'sheet' })
                ),
                h(InPlaceSurface, { testID: 'toast-stack' }),
                h(ModalLayer, { host: 'sheet', testID: 'sheet-modal' }),
                h(ModalLayer, { host: 'root', testID: 'root-modal' })
            )
        )

        // The app content is held out...
        expect(hasInertAncestor(byTestId(container, 'package-tabs'))).toBe(true)

        // ...while nothing meant to sit on top of it is.
        expect(hasInertAncestor(byTestId(container, 'toast-stack'))).toBe(false)
        expect(hasInertAncestor(byTestId(container, 'sheet-modal'))).toBe(false)
        expect(hasInertAncestor(byTestId(container, 'root-modal'))).toBe(false)
    })

    it('leaves the app interactive when no modal is open', () => {
        const { container } = render(
            h(
                OverlayProvider,
                null,
                h(
                    View,
                    { testID: 'app-root' },
                    h(View, { testID: 'package-tabs' }, h(Text, null, 'app content')),
                    h(OverlayHost, { name: 'sheet' })
                ),
                h(InPlaceSurface, { testID: 'toast-stack' })
            )
        )

        expect(hasInertAncestor(byTestId(container, 'package-tabs'))).toBe(false)
        expect(hasInertAncestor(byTestId(container, 'toast-stack'))).toBe(false)
    })

    // A menu or popover is not modal: the page behind it stays usable.
    it('leaves the app interactive for a non-modal layer', () => {
        function Menu() {
            useOverlayLayer({ isOpen: true, nodes: () => [], onDismiss: () => {} })
            return null
        }
        const { container } = render(
            h(
                OverlayProvider,
                null,
                h(
                    View,
                    { testID: 'app-root' },
                    h(View, { testID: 'package-tabs' }, h(Text, null, 'app content'))
                ),
                h(Menu)
            )
        )

        expect(hasInertAncestor(byTestId(container, 'package-tabs'))).toBe(false)
    })
})
