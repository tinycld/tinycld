// @vitest-environment happy-dom
//
// On native, the page below stays mounted when another page opens above it. Its dialog is drawn in a host above all
// pages, so it would stay on the screen of the new page.
import { cleanup, render } from '@testing-library/react'
import { Dialog, type DialogPresentation } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const page = vi.hoisted(() => ({
    pathname: '/cogs',
    url: () => ({ pathname: page.pathname, params: {}, href: page.pathname }),
}))
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useUrl: page.url,
    useReadCommittedUrl: () => page.url,
}))

afterEach(() => {
    cleanup()
    page.pathname = '/cogs'
})

test.each<DialogPresentation>([
    'dialog',
    'sheet',
])('a %s closes when another page opens', presentation => {
    const onClose = vi.fn()
    const screen = () =>
        h(
            GestureHandlerRootView,
            null,
            h(
                OverlayProvider,
                null,
                h(
                    Dialog,
                    { isOpen: true, onClose, title: 'Cog', presentation },
                    h(Text, null, 'body')
                )
            )
        )
    const { rerender } = render(screen())
    rerender(screen())
    expect(onClose).not.toHaveBeenCalled()

    page.pathname = '/gizmos'
    rerender(screen())
    expect(onClose).toHaveBeenCalledOnce()
})
