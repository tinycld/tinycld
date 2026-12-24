// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { AppList } from '@tinycld/core/client/internal/components/settings/AppList'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

vi.mock('@tinycld/core/client/lib/packages', () => ({
    useSortedPackages: () => [{ package: 'shop', label: 'Shop', icon: 'box', href: '/shop' }],
}))
const read = vi.hoisted(() => ({
    hidden: new Set<string>(),
    isReady: false,
    isError: false,
    retry: vi.fn(),
    setHidden: vi.fn(),
}))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenApps: () => ({ ...read }),
}))

beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(read, { isReady: false, isError: false })
    read.retry.mockClear()
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const cards = () => screen.queryAllByRole('checkbox').length
const isLoading = () => screen.queryByRole('progressbar') !== null
const failure = () => screen.queryByTestId('app-list-failure')

it('shows no card before the hidden apps are known', () => {
    const { rerender } = render(h(AppList))
    expect([cards(), isLoading(), failure()]).toEqual([0, true, null])
    read.isReady = true
    rerender(h(AppList))
    expect([cards(), isLoading(), failure()]).toEqual([1, false, null])
})

it('says that no answer comes, and shows the cards when it comes late', () => {
    const { rerender } = render(h(AppList))
    act(() => vi.advanceTimersByTime(60_000))
    expect([cards(), isLoading()]).toEqual([0, false])
    screen.getByText('Try again').click()
    expect(read.retry).toHaveBeenCalledTimes(1)
    read.isReady = true
    rerender(h(AppList))
    expect([cards(), failure()]).toEqual([1, null])
})

it('says at once that the read failed', () => {
    read.isError = true
    render(h(AppList))
    expect([cards(), isLoading()]).toEqual([0, false])
    expect(failure()).not.toBeNull()
})
