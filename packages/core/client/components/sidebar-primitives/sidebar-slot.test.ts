// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import {
    type SidebarContribution,
    SidebarSlot,
    type SidebarSlotName,
} from '@tinycld/core/client/components/sidebar-primitives/SidebarSlot'
import { Text } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

interface Entry {
    package: string
    load: () => Promise<{ default: SidebarContribution }>
}

const given = vi.hoisted(() => ({ lists: new Map<string, unknown[]>() }))

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => given.lists.get(name) ?? [],
}))

const FULL: SidebarSlotName = 'core.sidebarAfterLabels'
const EMPTY: SidebarSlotName = 'core.sidebarAfterTree'

const entry = (name: string, text: string) => ({
    package: name,
    load: vi.fn(async () => ({ default: () => h(Text, null, text) })),
})

const give = (...entries: Entry[]) => given.lists.set(FULL, entries)

beforeEach(() => given.lists.clear())
afterEach(cleanup)

it('draws nothing for a slot with no entry', () => {
    give(entry('cogs', 'cogs'))
    const { container } = render(h(SidebarSlot, { name: EMPTY }))
    expect(container.innerHTML).toBe('')
})

it('draws each entry in the order of the list, also two of one package', async () => {
    give(entry('widgets', 'first'), entry('cogs', 'second'), entry('cogs', 'third'))
    const { container } = render(h(SidebarSlot, { name: FULL }))
    await waitFor(() => expect(container.textContent).toBe('firstsecondthird'))
})

it('shows an entry while another one loads', async () => {
    const waiting: Entry = { package: 'cogs', load: () => new Promise(() => {}) }
    give(waiting, entry('widgets', 'ready'))
    const { container } = render(h(SidebarSlot, { name: FULL }))
    await waitFor(() => expect(container.textContent).toBe('ready'))
})

it('loads an entry one time, also when the sidebar renders again or opens again', async () => {
    const once = entry('cogs', 'once')
    give(once)
    const { container, rerender, unmount } = render(h(SidebarSlot, { name: FULL }))
    await waitFor(() => expect(container.textContent).toBe('once'))
    rerender(h(SidebarSlot, { name: FULL }))
    expect(container.textContent).toBe('once')
    unmount()
    const again = render(h(SidebarSlot, { name: FULL }))
    await waitFor(() => expect(again.container.textContent).toBe('once'))
    expect(once.load).toHaveBeenCalledTimes(1)
})
