import {
    MONITOR_TICK_MS,
    PROBE_INTERVAL_MS,
    startConnectionMonitor,
} from '@tinycld/core/lib/connection-monitor'
import { useConnectionStateStore } from '@tinycld/core/lib/stores/connection-state-store'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/lib/stores/connectivity-store'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'

type Status = 'connecting' | 'open' | 'closed' | 'stale'

const isReachable = () => useConnectivityStore.getState().isServerReachable
const shown = () => useConnectionStateStore.getState().state

beforeEach(() => void vi.useFakeTimers())

afterEach(() => {
    vi.useRealTimers()
    resetServerReachable()
    useConnectivityStore.getState().setOnline(true)
})

function monitor(first: Status = 'open') {
    let status = first
    const probe = vi.fn<() => Promise<void>>(() => Promise.resolve())
    const stop = startConnectionMonitor({ status: () => status, probe })
    onTestFinished(stop)
    return {
        probe,
        stop,
        become: (next: Status) => {
            status = next
        },
    }
}

it('asks nothing of the server while the connection is open', async () => {
    const { probe } = monitor()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(probe).not.toHaveBeenCalled()
    expect(shown()).toBe('hidden')
})

// A write waits up to 60 seconds for a lost connection, and no request fails meanwhile. The connection is `closed` between
// two tries.
it.each([
    'connecting',
    'closed',
] as const)('finds in seconds that the server of a connection that is %s is down, with no request of the app', async lost => {
    const { become, probe } = monitor()
    probe.mockRejectedValue(new Error('no answer'))
    become(lost)
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS + 2 * MONITOR_TICK_MS)
    expect(isReachable()).toBe(false)
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(shown()).toBe('unreachable')
})

it('does not call the server down for one check that fails', async () => {
    const { become, probe } = monitor()
    probe.mockRejectedValueOnce(new Error('no answer'))
    become('connecting')
    await vi.advanceTimersByTimeAsync(3 * PROBE_INTERVAL_MS)
    expect(isReachable()).toBe(true)
    expect(shown()).toBe('reconnecting')
})

it('finds that the server is back, also when nothing else asks', async () => {
    const { probe } = monitor()
    useConnectivityStore.getState().setServerReachable(false)
    await vi.advanceTimersByTimeAsync(2 * MONITOR_TICK_MS)
    expect(probe).toHaveBeenCalled()
    expect(isReachable()).toBe(true)
})

it('asks nothing while the device has no network', async () => {
    const { become, probe } = monitor()
    useConnectivityStore.getState().setOnline(false)
    become('connecting')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(probe).not.toHaveBeenCalled()
    expect(shown()).toBe('offline')
})

it('shows the end of an offline time at once', async () => {
    monitor()
    useConnectivityStore.getState().setOnline(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(shown()).toBe('offline')
    useConnectivityStore.getState().setOnline(true)
    expect(shown()).toBe('hidden')
})

it('hides the notice when it stops, and a late answer changes nothing', async () => {
    const { become, probe, stop } = monitor()
    let fail = () => {}
    probe.mockImplementation(
        () =>
            new Promise((_, reject) => {
                fail = () => reject(new Error('no answer'))
            })
    )
    useConnectivityStore.getState().setServerReachable(false)
    become('connecting')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(shown()).toBe('unreachable')
    stop()
    resetServerReachable()
    fail()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(shown()).toBe('hidden')
    expect(isReachable()).toBe(true)
})
