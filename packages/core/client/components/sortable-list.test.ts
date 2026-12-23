// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { SortableDragHandle, SortableList } from '@tinycld/core/client/components/SortableList'
import { createElement, type ReactNode } from 'react'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

// Vitest cannot load the library: it has `require` in its ES modules. As there, a prop of the caller goes over the
// default.
vi.mock('react-native-drax', async () => {
    const { View } = await import('react-native')
    interface ItemProps {
        sortable: unknown
        index: number
        dragHandle: boolean
        fixed: boolean
        children: ReactNode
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
        useSortableList: ({ data }: { data: string[] }) => ({ data }),
    }
})

afterEach(cleanup)

const APPS = ['Shop', 'Stock']
const nameOf = (name: string) => name

function renderList(isDisabled: boolean) {
    return render(
        h(SortableList<string>, {
            data: APPS,
            keyExtractor: nameOf,
            labelOf: nameOf,
            onReorder: () => {},
            renderItem: ({ item }) => [
                h(SortableDragHandle, { key: 'handle', label: item, disabled: isDisabled }),
                h(Text, { key: 'name' }, item),
            ],
        })
    )
}

it.each([
    ['', false],
    [', disabled', true],
])('names each row and its handle, and has no slider%s', (_, isDisabled) => {
    const { getAllByRole, queryByRole } = renderList(isDisabled)
    expect(getAllByRole('group').map(row => row.getAttribute('aria-label'))).toEqual(APPS)
    expect(getAllByRole('img').map(handle => handle.getAttribute('aria-label'))).toEqual([
        'Drag to move Shop',
        'Drag to move Stock',
    ])
    expect(queryByRole('slider')).toBeNull()
})
