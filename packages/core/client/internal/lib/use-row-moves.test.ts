// @vitest-environment happy-dom
// The part for native. `sortable-list.test.ts` has the web.
import { act, renderHook } from '@testing-library/react'
import {
    type RowControl,
    type RowControls,
    useRowFocus,
} from '@tinycld/core/client/internal/lib/use-row-focus'
import { useRowMoves } from '@tinycld/core/client/internal/lib/use-row-moves'
import { log } from '@tinycld/core/client/lib/logger'
import type { ViewInstance } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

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

const element = (name: string) => ({
    current: { name, isConnected: true } as unknown as ViewInstance,
})
const controls: RowControls = {
    handle: element('handle'),
    up: element('up'),
    down: element('down'),
}
const nameOf = (name: string) => name

/** A list, and the focus of its row Shop. Without `save` the caller gives each new order back at once. */
function renderMoves(save?: () => Promise<void>) {
    const onReorder = vi.fn((order: string[]) => (save ? save() : rerender(order)))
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
            const { step, noteStep, dropStep } = result.current
            if (step('Shop', 'down', dropStep)) noteStep(used)
        })
    return { stepDown, onReorder, rerender }
}

/** `moveFocus` sends in a frame after the step. */
function sent() {
    vi.advanceTimersToNextFrame()
    return send
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    announce.mockClear()
    send.mockClear()
})

afterEach(() => {
    vi.useRealTimers()
})

it.each([
    ['handle', 'handle'],
    ['down', 'up'],
] as const)('tells the position, and keeps the cursor on the row after a step with %s', (used, last) => {
    const { stepDown, onReorder, rerender } = renderMoves()
    stepDown(used)
    expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Shop', 'Notes'])
    expect(announce).toHaveBeenLastCalledWith('Shop, position 2 of 3', { queue: true })
    expect(sent()).toHaveBeenLastCalledWith(controls[used].current, 'focus')
    stepDown(used)
    expect(announce).toHaveBeenLastCalledWith('Shop, position 3 of 3', { queue: true })
    // The button "down" is disabled now
    expect(sent()).toHaveBeenLastCalledWith(controls[last].current, 'focus')
    // A change with no step takes no cursor: it can be anywhere on the screen
    rerender(['Shop', 'Stock', 'Notes'])
    expect(sent()).toHaveBeenCalledTimes(2)
})

it('takes no cursor for a later change after the save of a step failed', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => {})
    const { stepDown, rerender } = renderMoves(() => Promise.reject(new Error('refused')))
    stepDown('handle')
    await act(async () => {})
    rerender(['Stock', 'Shop', 'Notes'])
    expect(sent()).not.toHaveBeenCalled()
    vi.restoreAllMocks()
})
