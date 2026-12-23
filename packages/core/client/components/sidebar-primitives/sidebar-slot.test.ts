// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import {
    type SidebarContribution,
    SidebarSlot,
    type SidebarSlotName,
} from '@tinycld/core/client/components/sidebar-primitives/SidebarSlot'
import { Text } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    slot: FULL,
    package: name,
    load: vi.fn(async () => ({ default: () => h(Text, null, text) })),
})

const logged = (error: Error) => ['[core.slot]', error, { slot: FULL, package: 'cogs' }]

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

describe('an entry that fails', () => {
    // React writes each error that a boundary takes
    beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
    afterEach(() => void vi.restoreAllMocks())

    it('leaves the others when it does not load, and loads again in a new sidebar', async () => {
        const failure = new Error('no file')
        const broken = entry('cogs', 'later')
        broken.load.mockRejectedValueOnce(failure)
        give(entry('widgets', 'before'), broken, entry('widgets', 'after'))
        const { container, rerender, unmount } = render(h(SidebarSlot, { name: FULL }))
        await waitFor(() => expect(container.textContent).toBe('beforeafter'))
        await waitFor(() => expect(console.error).toHaveBeenCalledWith(...logged(failure)))
        rerender(h(SidebarSlot, { name: FULL }))
        expect(broken.load).toHaveBeenCalledTimes(1)
        unmount()
        const again = render(h(SidebarSlot, { name: FULL }))
        await waitFor(() => expect(again.container.textContent).toBe('beforelaterafter'))
    })

    it('leaves the others when it throws', async () => {
        const failure = new Error('no part')
        const Broken = () => {
            throw failure
        }
        const broken: Entry = { ...entry('cogs', ''), load: async () => ({ default: Broken }) }
        give(broken, entry('widgets', 'after'))
        const { container } = render(h(SidebarSlot, { name: FULL }))
        await waitFor(() => expect(container.textContent).toBe('after'))
        await waitFor(() => expect(console.error).toHaveBeenCalledWith(...logged(failure)))
    })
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
