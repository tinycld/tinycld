// @vitest-environment happy-dom
// The part for native. `sortable-list.test.ts` has the web.
import { act, renderHook } from '@testing-library/react'
import { type RowControls, useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import type { ViewInstance } from 'react-native'
import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
    Platform: { OS: 'ios' },
    AccessibilityInfo: {
        announceForAccessibilityWithOptions: vi.fn(),
        sendAccessibilityEvent: vi.fn(),
    },
}))
vi.mock('react-native', () => native)

const { announceForAccessibilityWithOptions: announce, sendAccessibilityEvent: send } =
    native.AccessibilityInfo

const element = (name: string) => ({ current: { name } as unknown as ViewInstance })
const controls: RowControls = {
    handle: element('handle'),
    up: element('up'),
    down: element('down'),
}
const nameOf = (name: string) => name

function renderMoves() {
    const onReorder = vi.fn((order: string[]) => rerender(order))
    const { result, rerender } = renderHook(
        (data: string[]) => {
            const moves = useRowMoves({ data, keyExtractor: nameOf, labelOf: nameOf, onReorder })
            return { ...moves, data }
        },
        { initialProps: ['Shop', 'Stock', 'Notes'] }
    )
    return { result, onReorder }
}

beforeEach(() => {
    announce.mockClear()
    send.mockClear()
})

it.each([
    ['handle', 'handle'],
    ['down', 'up'],
] as const)('tells the position, and keeps the cursor on the row after a step with %s', (used, last) => {
    const { result, onReorder } = renderMoves()
    const step = () => {
        act(() => result.current.step({ key: 'Shop', direction: 'down', used, controls }))
        result.current.restoreFocus(result.current.data)
    }
    step()
    expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Shop', 'Notes'])
    expect(announce).toHaveBeenLastCalledWith('Shop, position 2 of 3', { queue: true })
    expect(send).toHaveBeenLastCalledWith(controls[used].current, 'focus')
    step()
    expect(announce).toHaveBeenLastCalledWith('Shop, position 3 of 3', { queue: true })
    // The button "down" is disabled now
    expect(send).toHaveBeenLastCalledWith(controls[last].current, 'focus')
    expect(send).toHaveBeenCalledTimes(2)
})
