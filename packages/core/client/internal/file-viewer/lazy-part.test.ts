// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import { SlotEntryBoundary } from '@tinycld/core/client/components/SlotEntries'
import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const entry = {
    slot: 'core.previews',
    package: 'cogs',
    order: 0,
    load: async () => ({ default: null }),
}

const Loaded = ({ name }: { name: string }) => h(Text, null, name)

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

it('loads one time, and only when it shows', async () => {
    const load = vi.fn(async () => ({ default: Loaded }))
    const Part = lazyPart(load)
    expect(load).not.toHaveBeenCalled()
    const first = render(h(Part, { name: 'first' }))
    await waitFor(() => expect(first.container.textContent).toBe('first'))
    first.rerender(h(Part, { name: 'again' }))
    expect(first.container.textContent).toBe('again')
    const second = render(h(Part, { name: 'second' }))
    await waitFor(() => expect(second.container.textContent).toBe('second'))
    expect(load).toHaveBeenCalledTimes(1)
})

it('loads again at the next mount after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn(async () => ({ default: Loaded }))
    load.mockRejectedValueOnce(new Error('no file'))
    const Part = lazyPart(load)
    const place = () => render(h(SlotEntryBoundary, { entry }, h(Part, { name: 'ready' })))
    const failed = place()
    await waitFor(() => expect(failed.container.innerHTML).toBe(''))
    expect(load).toHaveBeenCalledTimes(1)
    const next = place()
    await waitFor(() => expect(next.container.textContent).toBe('ready'))
})
