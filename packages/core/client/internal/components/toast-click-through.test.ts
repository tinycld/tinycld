// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

/**
 * A toast sits over the top-right of every screen for its whole life. It must
 * not swallow the clicks meant for what it covers — a board header's controls
 * — so the card lets pointers through everywhere except its own targets: the
 * dismiss button and the optional action.
 */
describe('ToastRenderer', () => {
    afterEach(() => {
        cleanup()
        useToastStore.setState({ toasts: [] })
    })

    it('lets pointers fall through the card, except on its dismiss and action', () => {
        useToastStore.getState().addToast({
            title: 'Sprint 1 completed',
            body: '3 completed · 1 moved to Sprint 2',
            variant: 'success',
            duration: 4000,
            action: { label: 'Undo', onPress: () => {} },
        })
        const { container, getByRole, getByText } = render(
            h(OverlayProvider, null, h(ToastRenderer))
        )

        const takesPress = (node: Element | null) => {
            if (!node) throw new Error('a part of the toast is missing')
            return getComputedStyle(node).pointerEvents !== 'none'
        }
        expect(takesPress(container.querySelector('[data-testid="toast-card"]'))).toBe(false)
        // Android does not know `pointerEvents` of a `Text`, so each text and the icon has a view for it
        const icon = container.querySelector('[data-testid="toast-card"] svg')
        const text = getByText('Sprint 1 completed')
        const body = getByText('3 completed · 1 moved to Sprint 2')
        for (const part of [text, body, icon]) {
            expect(part?.parentElement?.dataset.testid).toBeUndefined()
            expect(takesPress(part?.parentElement ?? null)).toBe(false)
        }

        expect(takesPress(container.querySelector('[aria-label="Dismiss notification"]'))).toBe(
            true
        )
        expect(takesPress(getByRole('button', { name: 'Undo' }))).toBe(true)
    })

    // Without the role, Space does not press it in a browser either
    it('tells a screen reader that the action is a button', () => {
        const onPress = vi.fn()
        useToastStore.getState().addToast({
            title: 'Sprint 1 completed',
            variant: 'success',
            duration: 4000,
            action: { label: 'Undo', onPress },
        })
        const { getByRole } = render(h(OverlayProvider, null, h(ToastRenderer)))
        fireEvent.click(getByRole('button', { name: 'Undo' }))
        expect(onPress).toHaveBeenCalledOnce()
    })
})
