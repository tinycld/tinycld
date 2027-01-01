// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type SwipeAction, SwipeableRow } from '@tinycld/core/client/components/SwipeableRow'
import { Trash2 } from 'lucide-react-native'
import type { ReactElement, ReactNode } from 'react'
import { useEffect } from 'react'
import { AccessibilityInfo, Platform, Text } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../tests/element'
import { setOS } from '../../../../tests/native-os'

// A list that recycles a row gives it to another record. An action must never reach another record than the one that the
// user swiped, and several actions ask for no confirmation. The swipe itself is native: the stand-in records what the row
// gives it, and counts how often it mounts, because a new one is closed.
interface Swipeable {
    renderRightActions: () => ReactElement<{ onActionPress: (action: SwipeAction) => void }>
    onSwipeableOpenStartDrag?: () => void
}

const swipe = vi.hoisted(() => ({ mounts: 0, props: null as unknown }))

vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
    default: (props: Swipeable & { children: ReactNode }) => {
        swipe.props = props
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
    // React Native Web answers true, also with no screen reader
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false)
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

function row(rowId: string, action: SwipeAction) {
    return h(SwipeableRow, { rowId, actions: [action] }, h(Text, null, rowId))
}

const props = () => swipe.props as Swipeable
const startSwipe = () => act(() => props().onSwipeableOpenStartDrag?.())
const button = () => screen.queryByRole('button', { name: 'Star' })

test('a row draws its buttons only from its first swipe', () => {
    render(row('a', actionOf(vi.fn())))
    expect(button()).toBeNull()
    startSwipe()
    expect(button()).not.toBeNull()
})

test('a swiped row that gets another record is a new, closed row', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    startSwipe()
    rerender(row('b', actionOf(vi.fn())))
    expect(button()).toBeNull()
    expect(swipe.mounts).toBe(2)
})

// The start of a drag reaches JavaScript late, and the row can have another record by then
test('a drag that started on the record before does not open the row', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    const finger = { identifier: 0, pageX: 0, pageY: 0, target: screen.getByText('a') }
    fireEvent.touchStart(finger.target, { changedTouches: [finger], touches: [finger] })
    rerender(row('b', actionOf(vi.fn())))
    startSwipe()
    expect(button()).toBeNull()
    expect(swipe.mounts).toBe(2)
})

test('a row that was not swiped stays when it gets another record', () => {
    const { rerender } = render(row('a', actionOf(vi.fn())))
    rerender(row('b', actionOf(vi.fn())))
    expect(swipe.mounts).toBe(1)
})

test('a press on a button of the record before does nothing', () => {
    const onFirst = vi.fn()
    const onSecond = vi.fn()
    const { rerender } = render(row('a', actionOf(onFirst)))
    startSwipe()
    const old = props().renderRightActions()
    rerender(row('b', actionOf(onSecond)))
    act(() => old.props.onActionPress(actionOf(onFirst)))
    expect(onFirst).not.toHaveBeenCalled()
    expect(onSecond).not.toHaveBeenCalled()
})

test('a press on a button of the record of the row acts', () => {
    const onPress = vi.fn()
    render(row('a', actionOf(onPress)))
    startSwipe()
    act(() => props().renderRightActions().props.onActionPress(actionOf(onPress)))
    expect(onPress).toHaveBeenCalledOnce()
})

test('with a screen reader the buttons are there with no swipe', async () => {
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true)
    render(row('a', actionOf(vi.fn())))
    await vi.waitFor(() => expect(button()).not.toBeNull())
})
