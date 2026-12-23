import { FerrobaseError } from '@ferrobase/client'
import {
    type Direction,
    moveItem,
    nextPlace,
    settleOrders,
} from '@tinycld/core/client/internal/lib/row-order'
import { log } from '@tinycld/core/client/lib/logger'
import { useLayoutEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

interface RowMovesOptions<T> {
    data: T[]
    keyExtractor: (item: T, index: number) => string
    labelOf: (item: T) => string
    /** When it returns a promise that rejects, the order is dropped. */
    onReorder: (data: T[]) => unknown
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
    const [announcement, setAnnouncement] = useState({ count: 0, text: '' })
    const given = useRef<readonly string[][]>([])
    const lastKeys = useRef<readonly string[]>([])
    const draggedKey = useRef<string | null>(null)

    const isFixed = (item: T, index: number) =>
        isDraggable !== undefined && !isDraggable(item, index)
    const placeOf = (key: string, rows: readonly T[] = data) =>
        rows.findIndex((item, index) => keyExtractor(item, index) === key)

    useLayoutEffect(() => {
        const keys = data.map(keyExtractor)
        given.current = settleOrders(given.current, lastKeys.current, keys)
        lastKeys.current = keys
        // The drag of a row that goes away has no end event
        const isGone = draggedKey.current !== null && !keys.includes(draggedKey.current)
        if (isGone) draggedKey.current = null
    }, [data, keyExtractor])

    /** The rows of the caller, in the order after the last move. */
    function latestOrder(): T[] {
        const keys = given.current.at(-1)
        if (keys === undefined) return data
        return keys.flatMap(key => {
            const place = placeOf(key)
            return place === -1 ? [] : data.slice(place, place + 1)
        })
    }

    function canStep(key: string, direction: Direction): boolean {
        return nextPlace(data, placeOf(key), direction, isFixed) !== null
    }

    function announce(text: string): void {
        if (Platform.OS === 'web') {
            setAnnouncement(({ count }) => ({ count: count + 1, text }))
            return
        }
        // In the queue: the focus moves too, and VoiceOver reads the name of the control
        AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
    }

    /** Gives the order to the caller. `onRefused` runs when the caller returns a promise and it rejects. */
    function commit(order: T[], item: T, onRefused?: () => void): void {
        given.current = [...given.current, order.map(keyExtractor)]
        announce(`${labelOf(item)}, position ${order.indexOf(item) + 1} of ${order.length}`)
        const saved = onReorder(order)
        if (!(saved instanceof Promise)) return
        // The later orders start from the refused one, so they go too. The caller tells the user.
        saved.catch((error: unknown) => {
            given.current = []
            onRefused?.()
            // Only the code: the message can have a value of a record in it
            const code = error instanceof FerrobaseError ? error.code : 'unknown'
            log.warn('core.sortable-list', 'a new order was refused', { code })
        })
    }

    /** Moves the row one place. False when it cannot go there, or while a drag has no result. */
    function step(key: string, direction: Direction, onRefused: () => void): boolean {
        if (draggedKey.current !== null) return false
        const order = latestOrder()
        const from = placeOf(key, order)
        const to = nextPlace(order, from, direction, isFixed)
        const [item] = order.slice(from, from + 1)
        if (to === null || item === undefined) return false
        commit(moveItem(order, from, to, isFixed), item, onRefused)
        return true
    }

    function startDrag(key: string): void {
        draggedKey.current = key
    }

    /** For the end event of the row, which comes after a drop and after a cancel. */
    function endDrag(): void {
        // Drax gives the new order one frame after this event
        requestAnimationFrame(() => {
            draggedKey.current = null
        })
    }

    return { announcement, isFixed, placeOf, canStep, commit, step, startDrag, endDrag }
}
