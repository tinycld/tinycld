import {
    type Direction,
    isSameOrder,
    moveItem,
    nextPlace,
    settleOrders,
} from '@tinycld/core/client/internal/lib/row-order'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Platform, type ViewInstance } from 'react-native'

/** The parts of a row that can have the focus when the user moves the row. */
type RowControl = Direction | 'handle'
export type RowControls = Record<RowControl, RefObject<ViewInstance | null>>

interface Step {
    key: string
    direction: Direction
    /** The control that the user used, and all of its row. */
    used: RowControl
    controls: RowControls
}

interface RowMovesOptions<T> {
    data: T[]
    keyExtractor: (item: T, index: number) => string
    labelOf: (item: T) => string
    onReorder: (data: T[]) => void
    isDraggable?: (item: T, index: number) => boolean
}

/**
 * The moves of the rows of a sortable list, by a drag or by one step. Each step starts from the result of the move before
 * it, also when the caller has not given that order back.
 */
export function useRowMoves<T>({
    data,
    keyExtractor,
    labelOf,
    onReorder,
    isDraggable,
}: RowMovesOptions<T>) {
    const [announcement, setAnnouncement] = useState('')
    const given = useRef<readonly string[][]>([])
    const lastKeys = useRef<readonly string[]>([])
    const lastStep = useRef<(Step & { from: number }) | null>(null)

    const isFixed = (item: T, index: number) =>
        isDraggable !== undefined && !isDraggable(item, index)
    const placeOf = (rows: readonly T[], key: string) =>
        rows.findIndex((item, index) => keyExtractor(item, index) === key)

    useLayoutEffect(() => {
        const keys = data.map(keyExtractor)
        given.current = settleOrders(given.current, lastKeys.current, keys)
        lastKeys.current = keys
    }, [data, keyExtractor])

    /** The rows of the caller, in the order after the last move. */
    function latestOrder(): T[] {
        const keys = given.current.at(-1)
        if (keys === undefined) return data
        return keys.flatMap(key => {
            const place = placeOf(data, key)
            return place === -1 ? [] : data.slice(place, place + 1)
        })
    }

    function canStep(key: string, direction: Direction): boolean {
        return nextPlace(data, placeOf(data, key), direction, isFixed) !== null
    }

    function commit(order: T[], item: T): void {
        given.current = [...given.current, order.map(keyExtractor)]
        const text = `${labelOf(item)}, position ${order.indexOf(item) + 1} of ${order.length}`
        if (Platform.OS === 'web') setAnnouncement(text)
        // In the queue: the focus moves too, and VoiceOver reads the name of the control
        else AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
        onReorder(order)
    }

    function step({ key, direction, used, controls }: Step): void {
        const order = latestOrder()
        const from = placeOf(order, key)
        const to = nextPlace(order, from, direction, isFixed)
        const [item] = order.slice(from, from + 1)
        if (to === null || item === undefined) return
        lastStep.current = { key, direction, used, controls, from: placeOf(data, key) }
        commit(moveItem(order, from, to, isFixed), item)
    }

    /**
     * Gives the focus back to the row that the user moved, because the browser takes it from an element that changes its
     * place. Call it after each render, with the rows on the screen: they can be one render behind `data`.
     */
    function restoreFocus(shown: readonly T[]): void {
        const last = lastStep.current
        if (last === null || !isSameOrder(shown.map(keyExtractor), lastKeys.current)) return
        // Else a further order comes back, and the row moves again
        if (given.current.length === 0) lastStep.current = null
        const { key, direction, used, controls, from } = last
        if (placeOf(shown, key) === from || isFocusElsewhere(controls)) return
        const other = direction === 'up' ? 'down' : 'up'
        const target = used === 'handle' || canStep(key, used) ? used : other
        const element = controls[target].current
        if (element !== null) moveFocus(element)
    }

    return { announcement, isFixed, canStep, commit, step, restoreFocus }
}

/** The user went to another control before the new order came back. */
function isFocusElsewhere(controls: RowControls): boolean {
    if (Platform.OS !== 'web') return false
    const active: unknown = document.activeElement
    const own = Object.values(controls).map(control => control.current)
    return active !== null && active !== document.body && !own.some(element => element === active)
}
