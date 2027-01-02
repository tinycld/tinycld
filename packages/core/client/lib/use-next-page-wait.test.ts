// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { NEXT_PAGE_WAIT, useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { afterEach, expect, test } from 'vitest'

// A next page of a live list waits with no limit while the server is away, and no error comes. So the list must say it.
const set = (state: { isOnline?: boolean; isServerReachable?: boolean }) =>
    act(() => useConnectivityStore.setState(state))

afterEach(() => {
    cleanup()
    set({ isOnline: true, isServerReachable: true })
})

const waitOf = (isLoadingNext: boolean) => renderHook(() => useNextPageWait(isLoadingNext)).result

test('a next page that loads while the server is away waits, and the text goes at the return', () => {
    const wait = waitOf(true)
    expect(wait.current).toBeNull()
    set({ isServerReachable: false })
    expect(wait.current).toBe(NEXT_PAGE_WAIT)
    set({ isServerReachable: true })
    expect(wait.current).toBeNull()
})

test('a next page that loads with no network waits', () => {
    set({ isOnline: false })
    expect(waitOf(true).current).toBe(NEXT_PAGE_WAIT)
})

test('a list that loads no next page says nothing', () => {
    set({ isServerReachable: false })
    expect(waitOf(false).current).toBeNull()
})
