// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Text } from 'react-native'
import { afterEach, expect, it } from 'vitest'
import { h } from '../../../../../tests/element'

afterEach(cleanup)

const nextFrame = () => act(() => new Promise<void>(done => requestAnimationFrame(() => done())))

function page(isOpen: boolean) {
    return h(
        OverlayProvider,
        null,
        h('button', { id: 'opener', type: 'button' }, 'Open'),
        h(Sheet, { isOpen, onClose: () => {}, title: 'Sheet' }, h(Text, null, 'body'))
    )
}

// The sheet keeps its surface, and the focus in it, while it moves out
it('gives the focus back to the opener one frame after the close', async () => {
    const { rerender } = render(page(false))
    const opener = document.getElementById('opener')
    opener?.focus()

    rerender(page(true))
    await nextFrame()
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull()

    rerender(page(false))
    await nextFrame()
    expect(document.activeElement?.id).toBe('opener')
})
