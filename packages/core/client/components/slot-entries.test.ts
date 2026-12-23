// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import type { ComponentType } from 'react'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

const given = vi.hoisted(() => ({ entries: [] as unknown[] }))

vi.mock('ferrobase:packages', () => ({ packages: [], slot: () => given.entries }))

interface GroupProps {
    groupId: string
}

// No slot of core has props yet
const GroupEntries = SlotEntries as ComponentType<{ name: string; props: GroupProps }>

afterEach(cleanup)

it('gives the props of the owner to each entry, also when they change', async () => {
    const entry = (name: string) => ({
        slot: 'core.groupDrawer',
        package: name,
        load: async () => ({
            default: ({ groupId }: GroupProps) => h(Text, null, `${name}:${groupId} `),
        }),
    })
    given.entries = [entry('cogs'), entry('widgets')]
    const drawer = (groupId: string) =>
        h(GroupEntries, { name: 'core.groupDrawer', props: { groupId } })
    const { container, rerender } = render(drawer('g1'))
    await waitFor(() => expect(container.textContent).toBe('cogs:g1 widgets:g1 '))
    rerender(drawer('g2'))
    expect(container.textContent).toBe('cogs:g2 widgets:g2 ')
})
