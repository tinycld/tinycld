// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { PackageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { Text } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const read = vi.hoisted(() => ({ hidden: new Set<string>() }))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenNames: () => ({ ...read, isReady: true, isError: false, retry: () => {} }),
}))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({
    useCurrentRole: () => ({ isOwner: false }),
}))
vi.mock('@tinycld/core/client/components/PressableLink', () => ({ PressableLink: () => null }))

afterEach(() => {
    cleanup()
    read.hidden = new Set()
})

const gate = (name: string) => h(PackageGate, { name }, h(Text, null, 'the page'))

it('tells a screen reader that the open page closes', () => {
    const { container, rerender } = render(gate('shop'))
    // A screen reader can miss a live region that comes with its text in it
    const region = container.querySelector('[aria-live="polite"]')
    expect(region?.textContent).toBe('')
    expect(screen.queryByText('the page')).not.toBeNull()

    read.hidden = new Set(['shop'])
    rerender(gate('shop'))
    expect(region?.isConnected).toBe(true)
    expect(region?.textContent).toBe('This app is turned off.')
    expect(screen.queryByText('the page')).toBeNull()

    read.hidden = new Set()
    rerender(gate('shop'))
    expect(region?.textContent).toBe('')
    expect(screen.queryByText('the page')).not.toBeNull()
})
