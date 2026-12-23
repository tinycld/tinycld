// @vitest-environment happy-dom
// The part for native. `sortable-list.test.ts` has the web.
import { act, renderHook } from '@testing-library/react'
import {
    type RowControl,
    type RowControls,
    useRowFocus,
} from '@tinycld/core/client/internal/lib/use-row-focus'
import { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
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

/** A list, and the focus of its row Shop. The caller gives each new order back at once. */
function renderMoves() {
    const onReorder = vi.fn((order: string[]) => rerender(order))
    const { result, rerender } = renderHook(
        (data: string[]) => {
            const moves = useRowMoves({ data, keyExtractor: nameOf, labelOf: nameOf, onReorder })
            const canMove = { up: moves.canStep('Shop', 'up'), down: moves.canStep('Shop', 'down') }
            const focus = useRowFocus({ place: moves.placeOf('Shop'), canMove, controls })
            return { ...moves, ...focus }
        },
        { initialProps: ['Shop', 'Stock', 'Notes'] }
    )
    const stepDown = (used: RowControl) =>
        act(() => {
            if (result.current.step('Shop', 'down')) result.current.noteStep(used)
        })
    return { stepDown, onReorder, rerender }
}

beforeEach(() => {
    announce.mockClear()
    send.mockClear()
})

it.each([
    ['handle', 'handle'],
    ['down', 'up'],
] as const)('tells the position, and keeps the cursor on the row after a step with %s', (used, last) => {
    const { stepDown, onReorder, rerender } = renderMoves()
    stepDown(used)
    expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Shop', 'Notes'])
    expect(announce).toHaveBeenLastCalledWith('Shop, position 2 of 3', { queue: true })
    expect(send).toHaveBeenLastCalledWith(controls[used].current, 'focus')
    stepDown(used)
    expect(announce).toHaveBeenLastCalledWith('Shop, position 3 of 3', { queue: true })
    // The button "down" is disabled now
    expect(send).toHaveBeenLastCalledWith(controls[last].current, 'focus')
    // A change with no step takes no cursor: it can be anywhere on the screen
    rerender(['Shop', 'Stock', 'Notes'])
    expect(send).toHaveBeenCalledTimes(2)
})
