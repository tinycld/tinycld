// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import { type ComponentType, useEffect } from 'react'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface GroupProps {
    groupId: string
}

// No slot of core has props yet
declare module 'ferrobase:packages' {
    interface SlotTypes {
        'test.group': ComponentType<GroupProps>
        'test.count': ComponentType<{ count: number }>
        'test.plain': ComponentType
        'test.data': { label: string }
    }
}

const given = vi.hoisted(() => ({ lists: new Map<string, unknown[]>() }))

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => given.lists.get(name) ?? [],
}))

const AnyEntries = SlotEntries as ComponentType<{ name: string; props: GroupProps }>

const place = (name: string, groupId: string) => h(AnyEntries, { name, props: { groupId } })

const entry = (slot: string, name: string) => ({
    slot,
    package: name,
    load: async () => ({
        default: ({ groupId }: GroupProps) => h(Text, null, `${slot}:${name}:${groupId} `),
    }),
})

const read = vi.hoisted(() => ({ hidden: new Set<string>() }))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenNames: () => ({ ...read, isReady: true, isError: false, retry: () => {} }),
}))

afterEach(() => {
    cleanup()
    read.hidden = new Set()
})

it('draws nothing of a hidden app, and draws it again when the owner shows the app', async () => {
    given.lists.set('test.group', [entry('test.group', 'cogs'), entry('test.group', 'widgets')])
    read.hidden = new Set(['cogs'])
    const { container, rerender } = render(place('test.group', 'g1'))
    await waitFor(() => expect(container.textContent).toBe('test.group:widgets:g1 '))
    read.hidden = new Set()
    rerender(place('test.group', 'g1'))
    await waitFor(() =>
        expect(container.textContent).toBe('test.group:cogs:g1 test.group:widgets:g1 ')
    )
})

it('gives the props of the owner to each entry, also when they change', async () => {
    given.lists.set('test.group', [entry('test.group', 'cogs'), entry('test.group', 'widgets')])
    const { container, rerender } = render(place('test.group', 'g1'))
    await waitFor(() =>
        expect(container.textContent).toBe('test.group:cogs:g1 test.group:widgets:g1 ')
    )
    rerender(place('test.group', 'g2'))
    expect(container.textContent).toBe('test.group:cogs:g2 test.group:widgets:g2 ')
})

it('shows the entry of the other slot when the name changes, also of the same package', async () => {
    given.lists.set('test.group', [entry('test.group', 'cogs')])
    given.lists.set('test.plain', [entry('test.plain', 'cogs')])
    const { container, rerender } = render(place('test.group', 'g1'))
    await waitFor(() => expect(container.textContent).toBe('test.group:cogs:g1 '))
    rerender(place('test.plain', 'g1'))
    await waitFor(() => expect(container.textContent).toBe('test.plain:cogs:g1 '))
})

it('keeps the entries of the other packages mounted when the owner hides an app', async () => {
    let mounts = 0
    const Counted = () => {
        useEffect(() => {
            mounts += 1
        }, [])
        return h(Text, null, 'counted ')
    }
    const counted = () => ({
        slot: 'test.group',
        package: 'widgets',
        load: async () => ({ default: Counted }),
    })
    // A package can give more than one entry
    given.lists.set('test.group', [entry('test.group', 'cogs'), counted(), counted()])
    const { container, rerender } = render(place('test.group', 'g1'))
    await waitFor(() => expect(container.textContent).toBe('test.group:cogs:g1 counted counted '))
    read.hidden = new Set(['cogs'])
    rerender(place('test.group', 'g1'))
    expect(container.textContent).toBe('counted counted ')
    expect(mounts).toBe(2)
})

/** Only for `tsc`: it fails when the line after `@ts-expect-error` has no error. */
export function typesOfSlotEntries(either: 'test.group' | 'test.count') {
    return [
        SlotEntries({ name: 'test.group', props: { groupId: 'g1' } }),
        SlotEntries({ name: 'test.plain' }),
        SlotEntries({ name: either, props: { groupId: 'g1', count: 1 } }),
        // @ts-expect-error The slot needs props
        SlotEntries({ name: 'test.group' }),
        // @ts-expect-error The type of the prop is wrong
        SlotEntries({ name: 'test.group', props: { groupId: 1 } }),
        // @ts-expect-error The entries of the other slot need `count`
        SlotEntries({ name: either, props: { groupId: 'g1' } }),
        // @ts-expect-error The entries are not components
        SlotEntries({ name: 'test.data' }),
    ]
}
