// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SortableDragHandle, SortableList } from '@tinycld/core/client/components/SortableList'
import { createElement, type ReactNode } from 'react'
import { Text } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface DragEnd {
    data: string[]
    fromItem: string
}

/** Ends a drag of the list, as the library does. */
const library = vi.hoisted(() => ({ endDrag: (_event: DragEnd): void => {} }))

// Vitest cannot load the library: it has `require` in its ES modules. As there, a prop of the caller goes over the
// default, and new rows show one render after the list gets them.
vi.mock('react-native-drax', async () => {
    const { View } = await import('react-native')
    const { useLayoutEffect, useState } = await import('react')
    interface ItemProps {
        sortable: unknown
        index: number
        dragHandle: boolean
        fixed: boolean
        children: ReactNode
    }
    interface ListOptions {
        data: string[]
        onReorder: (event: DragEnd) => void
    }
    const SortableItem = ({ sortable, index, dragHandle, fixed, ...props }: ItemProps) =>
        createElement(View, {
            accessibilityRole: 'adjustable',
            accessibilityLabel: `Item ${index + 1} of 2`,
            ...props,
        })
    const Children = ({ children }: { children: ReactNode }) => children
    return {
        DraxHandle: Children,
        SortableContainer: Children,
        SortableItem,
        useSortableList: ({ data, onReorder }: ListOptions) => {
            const [shown, setShown] = useState(data)
            useLayoutEffect(() => {
                setShown(data)
                library.endDrag = onReorder
            }, [data, onReorder])
            return { data: shown }
        },
    }
})

afterEach(cleanup)

const APPS = ['Shop', 'Stock']
const nameOf = (name: string) => name

interface ListOptions {
    apps?: string[]
    isDisabled?: boolean
    onReorder?: (order: string[]) => void
    isDraggable?: (name: string) => boolean
}

function list({
    apps = APPS,
    isDisabled = false,
    onReorder = () => {},
    isDraggable,
}: ListOptions = {}) {
    return h(SortableList<string>, {
        data: apps,
        keyExtractor: nameOf,
        labelOf: nameOf,
        onReorder,
        isDraggable,
        renderItem: ({ item }) => [
            h(SortableDragHandle, { key: 'handle', disabled: isDisabled }),
            h(Text, { key: 'name' }, item),
        ],
    })
}

/** A list whose caller gives each new order back at once. */
function renderSaved(apps: string[], options: ListOptions = {}) {
    const onReorder = vi.fn((order: string[]) =>
        rerender(list({ ...options, apps: order, onReorder }))
    )
    const { rerender } = render(list({ ...options, apps, onReorder }))
    return onReorder
}

const rows = () => screen.getAllByRole('group').map(row => row.getAttribute('aria-label'))
const control = (name: string) => screen.getByRole('button', { name })
const isDisabled = (name: string) => control(name).getAttribute('aria-disabled') === 'true'
const focused = () => document.activeElement?.getAttribute('aria-label')

/** A press with the keyboard: the control has the focus. */
function press(name: string) {
    act(() => control(name).focus())
    fireEvent.click(control(name))
}

it.each([
    ['', false],
    [', disabled', true],
])('names each row and its handle, and has no slider%s', (_, isDisabled) => {
    render(list({ isDisabled }))
    expect(rows()).toEqual(APPS)
    expect(screen.getAllByRole('img').map(handle => handle.getAttribute('aria-label'))).toEqual([
        'Drag to move Shop',
        'Drag to move Stock',
    ])
    expect(screen.queryByRole('slider')).toBeNull()
})

describe('the controls of a row', () => {
    it('are there with the handle, and those with no place to go are disabled', () => {
        render(list({ apps: ['Shop', 'Stock', 'Notes'] }))
        const names = ['Shop', 'Stock', 'Notes'].flatMap(name => [
            `Move ${name} up`,
            `Move ${name} down`,
        ])
        expect(names.filter(isDisabled)).toEqual(['Move Shop up', 'Move Notes down'])
    })

    it('are disabled with the handle', () => {
        const onReorder = vi.fn()
        render(list({ isDisabled: true, onReorder }))
        fireEvent.click(control('Move Shop down'))
        expect(isDisabled('Move Shop down')).toBe(true)
        expect(onReorder).not.toHaveBeenCalled()
    })

    it('are absent in a fixed row, and the other rows go across it', () => {
        const isDraggable = (name: string) => name !== 'Stock'
        const onReorder = renderSaved(['Shop', 'Stock', 'Notes'], { isDraggable })
        expect(screen.queryByRole('button', { name: /Stock/ })).toBeNull()
        press('Move Shop down')
        expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Notes', 'Shop'])
        expect(isDisabled('Move Shop down')).toBe(true)
        expect(isDisabled('Move Notes up')).toBe(true)
    })

    it('refuse a handle outside a row, which would have no name', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(() => render(h(SortableDragHandle))).toThrow('SortableDragHandle')
        vi.restoreAllMocks()
    })
})

describe('a move with a control', () => {
    it('keeps the focus on the item, and gives it to the other control at the end', () => {
        renderSaved(['Shop', 'Stock', 'Notes'])
        press('Move Shop down')
        expect(rows()).toEqual(['Stock', 'Shop', 'Notes'])
        expect(focused()).toBe('Move Shop down')
        press('Move Shop down')
        expect(rows()).toEqual(['Stock', 'Notes', 'Shop'])
        expect(focused()).toBe('Move Shop up')
        press('Move Shop up')
        expect(focused()).toBe('Move Shop up')
    })

    it('takes no focus from a control that the user went to before the order came back', () => {
        const { rerender } = render(list())
        press('Move Shop down')
        const elsewhere = document.body.appendChild(document.createElement('button'))
        elsewhere.focus()
        rerender(list({ apps: ['Stock', 'Shop'] }))
        expect(rows()).toEqual(['Stock', 'Shop'])
        expect(document.activeElement).toBe(elsewhere)
        elsewhere.remove()
    })

    it('tells the new position in one live region', () => {
        renderSaved(['Shop', 'Stock', 'Notes'])
        const regions = document.querySelectorAll('[aria-live]')
        expect(regions).toHaveLength(1)
        expect(regions[0]?.getAttribute('aria-live')).toBe('polite')
        expect(regions[0]?.textContent).toBe('')
        press('Move Shop down')
        expect(regions[0]?.textContent).toBe('Shop, position 2 of 3')
        press('Move Shop down')
        expect(regions[0]?.textContent).toBe('Shop, position 3 of 3')
    })

    it('starts from the last order while the caller has not given it back', () => {
        const apps = ['Shop', 'Stock', 'Notes', 'Files']
        const onReorder = vi.fn()
        const { rerender } = render(list({ apps, onReorder }))
        press('Move Shop down')
        press('Move Shop down')
        const [[first], [second]] = onReorder.mock.calls
        expect(first).toEqual(['Stock', 'Shop', 'Notes', 'Files'])
        expect(second).toEqual(['Stock', 'Notes', 'Shop', 'Files'])
        // The caller renders again with the old order, then gives the first one back
        rerender(list({ apps: [...apps], onReorder }))
        rerender(list({ apps: first, onReorder }))
        press('Move Shop down')
        expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Notes', 'Files', 'Shop'])
    })

    it('starts from the old order again after the caller refused the new one', () => {
        const onReorder = vi.fn()
        const apps = ['Shop', 'Stock', 'Notes']
        const { rerender } = render(list({ apps, onReorder }))
        press('Move Shop down')
        rerender(list({ apps: ['Stock', 'Shop', 'Notes'], onReorder }))
        rerender(list({ apps, onReorder }))
        press('Move Shop down')
        expect(onReorder).toHaveBeenLastCalledWith(['Stock', 'Shop', 'Notes'])
    })

    it('starts from the result of a drag', () => {
        const onReorder = vi.fn()
        render(list({ apps: ['Shop', 'Stock', 'Notes'], onReorder }))
        act(() => library.endDrag({ data: ['Notes', 'Shop', 'Stock'], fromItem: 'Notes' }))
        expect(onReorder).toHaveBeenLastCalledWith(['Notes', 'Shop', 'Stock'])
        press('Move Shop down')
        expect(onReorder).toHaveBeenLastCalledWith(['Notes', 'Stock', 'Shop'])
    })
})
