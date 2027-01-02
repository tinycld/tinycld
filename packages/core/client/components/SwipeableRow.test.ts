// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type SwipeAction, SwipeableRow } from '@tinycld/core/client/components/SwipeableRow'
import { Trash2 } from 'lucide-react-native'
import type { ReactElement, ReactNode, Ref } from 'react'
import { useEffect, useImperativeHandle } from 'react'
import { Platform, Text } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../tests/element'
import { setOS } from '../../../../tests/native-os'

// A list that recycles a row gives it to another record. An action must never reach another record than the one that the
// user swiped, and several actions ask for no confirmation. The swipe itself is native: the stand-in records what the row
// gives it, and counts how often it mounts, because a new one is closed.
interface Swipeable {
    renderRightActions: () => ReactElement<{ onActionPress: (action: SwipeAction) => void }>
}

const swipe = vi.hoisted(() => ({ mounts: 0, props: null as unknown, close: vi.fn() }))

vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
    default: (props: Swipeable & { children: ReactNode; ref: Ref<{ close: () => void }> }) => {
        swipe.props = props
        useImperativeHandle(props.ref, () => ({ close: swipe.close }), [])
        useEffect(() => {
            swipe.mounts += 1
        }, [])
        return h('div', null, props.renderRightActions(), props.children)
    },
}))

const webOS = Platform.OS

beforeEach(() => {
    setOS('ios')
    swipe.mounts = 0
    swipe.close.mockClear()
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    Platform.OS = webOS
})

const actionOf = (onPress: () => void): SwipeAction => ({
    icon: Trash2,
    label: 'Star',
    onPress,
    tone: 'warning',
})

function row(rowId: string, action: SwipeAction, enabled = true) {
    return h(SwipeableRow, { rowId, actions: [action], enabled }, h(Text, null, rowId))
}

const props = () => swipe.props as Swipeable
// A swipe starts with a touch on the row
function touch(text: string) {
    const finger = { identifier: 0, pageX: 0, pageY: 0, target: screen.getByText(text) }
    fireEvent.touchStart(finger.target, { changedTouches: [finger], touches: [finger] })
    fireEvent.touchEnd(finger.target, { changedTouches: [finger], touches: [] })
}

test('a touched row that gets another record is a new, closed row', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    touch('a')
    rerender(row('b', actionOf(vi.fn())))
    expect(swipe.mounts).toBe(2)
})

test('a second touch, on the new record, does not keep the swipe of the record before', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    touch('a')
    rerender(row('b', actionOf(vi.fn())))
    touch('b')
    expect(swipe.mounts).toBe(2)
})

// As when a selection starts: the buttons of an open row stay reachable else
test('an open row closes when the swipe goes off', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    swipe.close.mockClear()
    rerender(row('a', actionOf(vi.fn()), false))
    expect(swipe.close).toHaveBeenCalled()
})

test('a row with no touch stays when it gets another record', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    rerender(row('b', actionOf(vi.fn())))
    expect(swipe.mounts).toBe(1)
})

test('a press on a button of the record before does nothing', () => {
    const onFirst = vi.fn()
    const onSecond = vi.fn()
    const { rerender } = render(row('a', actionOf(onFirst)))
    touch('a')
    const old = props().renderRightActions()
    rerender(row('b', actionOf(onSecond)))
    act(() => old.props.onActionPress(actionOf(onFirst)))
    expect(onFirst).not.toHaveBeenCalled()
    expect(onSecond).not.toHaveBeenCalled()
})

test('a press on a button of the record of the row acts', () => {
    const onPress = vi.fn()
    render(row('a', actionOf(onPress)))
    touch('a')
    act(() => props().renderRightActions().props.onActionPress(actionOf(onPress)))
    expect(onPress).toHaveBeenCalledOnce()
})
