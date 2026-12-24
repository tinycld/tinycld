// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Text } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

describe('the button "Close" for a screen reader', () => {
    const closeButtons = () => screen.getAllByRole('button', { name: 'Close' })

    it('is only the one of the title', () => {
        render(page(true))
        expect(closeButtons()).toHaveLength(1)
        expect(closeButtons()[0].closest('[role="dialog"]')).not.toBeNull()
    })

    it('is the backdrop of a sheet with no title', () => {
        const props = { isOpen: true, onClose: () => {}, label: 'Sheet' }
        render(h(OverlayProvider, null, h(Sheet, props, h(Text, null, 'body'))))
        expect(closeButtons()).toHaveLength(1)
        expect(closeButtons()[0].closest('[role="dialog"]')).toBeNull()
    })

    it('is not the backdrop of a sheet whose content has its own', () => {
        const props = { isOpen: true, onClose: () => {}, label: 'Sheet', hasOwnClose: true }
        render(h(OverlayProvider, null, h(Sheet, props, h(Text, null, 'body'))))
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    })
})

describe('a sheet that opens from a button in a centered dialog', () => {
    async function openAbove(props: { onRestoreFocus?: () => void } = {}) {
        const pageOf = (isOpen: boolean) =>
            h(
                OverlayProvider,
                null,
                h(
                    Dialog,
                    { isOpen: true, onClose: () => {}, title: 'Dialog', presentation: 'dialog' },
                    h('button', { id: 'opener', type: 'button' }, 'Open'),
                    h('button', { id: 'other', type: 'button' }, 'Other')
                ),
                h(Sheet, { isOpen, onClose: () => {}, title: 'Sheet', ...props }, 'body')
            )
        const { rerender } = render(pageOf(false))
        document.getElementById('opener')?.focus()
        rerender(pageOf(true))
        await nextFrame()
        // The backdrop of the dialog comes first
        const backdrops = document.querySelectorAll<HTMLElement>('[data-overlay-backdrop]')
        const backdrop = [...backdrops].at(-1)
        if (!backdrop) throw new Error('the sheet has no backdrop')
        return { backdrop, close: () => rerender(pageOf(false)) }
    }

    // A browser moves the focus to the backdrop at the press, and happy-dom does not
    it('gives the focus back after a press on its backdrop', async () => {
        const { backdrop, close } = await openAbove()
        backdrop.focus()
        expect(document.activeElement).toBe(backdrop)
        close()
        await nextFrame()
        expect(document.activeElement?.id).toBe('opener')
    })

    it('leaves the focus to its owner after a press on its backdrop', async () => {
        const onRestoreFocus = vi.fn(() => document.getElementById('other')?.focus())
        const { backdrop, close } = await openAbove({ onRestoreFocus })
        backdrop.focus()
        close()
        await nextFrame()
        expect(onRestoreFocus).toHaveBeenCalledOnce()
        expect(document.activeElement?.id).toBe('other')
    })
})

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
