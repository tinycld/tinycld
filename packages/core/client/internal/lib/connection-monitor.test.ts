import {
    MONITOR_TICK_MS,
    startConnectionMonitor,
} from '@tinycld/core/client/internal/lib/connection-monitor'
import { FIRST_PAUSE_MS } from '@tinycld/core/client/internal/lib/growing-pause'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import {
    resetServerReachable,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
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
    let isActive = true
    const probe = vi.fn<() => Promise<void>>(() => Promise.resolve())
    const onServerBack = vi.fn<() => void>()
    const stop = startConnectionMonitor({
        status: () => status,
        probe,
        isActive: () => isActive,
        onServerBack,
    })
    onTestFinished(stop)
    return {
        probe,
        onServerBack,
        stop,
        become: (next: Status) => {
            status = next
        },
        setActive: (next: boolean) => {
            isActive = next
        },
    }
}

/** A server that does not answer. It gives the time of each check. */
function deadServer(probe: ReturnType<typeof monitor>['probe']) {
    const times: number[] = []
    probe.mockImplementation(() => {
        times.push(Date.now())
        return Promise.reject(new Error('no answer'))
    })
    return times
}

const pauses = (times: number[]) => times.slice(1).map((time, index) => time - times[index])

it('tells if the connection was open one time, until it stops', async () => {
    const hasConnected = () => useConnectionStateStore.getState().hasConnected
    const { become, stop } = monitor('connecting')
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(hasConnected()).toBe(false)
    become('open')
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(hasConnected()).toBe(true)
    become('closed')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(hasConnected()).toBe(true)
    stop()
    expect(hasConnected()).toBe(false)
})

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
    await vi.advanceTimersByTimeAsync(FIRST_PAUSE_MS + 2 * MONITOR_TICK_MS)
    expect(isReachable()).toBe(false)
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(shown()).toBe('unreachable')
})

it('does not call the server down for one check that fails', async () => {
    const { become, probe } = monitor()
    probe.mockRejectedValueOnce(new Error('no answer'))
    become('connecting')
    await vi.advanceTimersByTimeAsync(3 * FIRST_PAUSE_MS)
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

it('tells one time that the server is back, after a check that failed', async () => {
    const { become, probe, onServerBack } = monitor()
    probe.mockRejectedValueOnce(new Error('no answer'))
    become('closed')
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(onServerBack).not.toHaveBeenCalled()
    // The next checks answer while the connection is still lost
    await vi.advanceTimersByTimeAsync(3 * FIRST_PAUSE_MS)
    expect(onServerBack).toHaveBeenCalledTimes(1)
})

// A request that the client refuses in its wait after failed renewals also calls the server down. A call here would
// end that wait, and each lost answer of a renewal uses one of the few that the server permits
it('tells nothing when a request called the server down and each check got an answer', async () => {
    const { onServerBack, probe } = monitor()
    useConnectivityStore.getState().setServerReachable(false)
    await vi.advanceTimersByTimeAsync(2 * MONITOR_TICK_MS)
    expect(probe).toHaveBeenCalled()
    expect(onServerBack).not.toHaveBeenCalled()
})

it('tells that the server is back at most one time in a minute', async () => {
    const { become, probe, onServerBack } = monitor()
    const outage = async () => {
        probe.mockRejectedValueOnce(new Error('no answer'))
        become('closed')
        await vi.advanceTimersByTimeAsync(3 * FIRST_PAUSE_MS)
        become('open')
        await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    }
    await outage()
    await outage()
    expect(onServerBack).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    await outage()
    expect(onServerBack).toHaveBeenCalledTimes(2)
})

it('tells nothing of a server that never failed to answer', async () => {
    const { become, onServerBack } = monitor()
    become('connecting')
    await vi.advanceTimersByTimeAsync(3 * FIRST_PAUSE_MS)
    expect(onServerBack).not.toHaveBeenCalled()
})

it('asks nothing while the device has no network', async () => {
    const { become, probe } = monitor()
    useConnectivityStore.getState().setOnline(false)
    become('connecting')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(probe).not.toHaveBeenCalled()
    expect(shown()).toBe('offline')
})

it('waits longer after each check that fails, up to a limit', async () => {
    const { become, probe } = monitor()
    const times = deadServer(probe)
    become('closed')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(pauses(times)).toEqual([3_000, 6_000, 12_000, 24_000, 30_000, 30_000])
})

it('asks nothing in the background, and soon after the return', async () => {
    const { become, probe, setActive } = monitor()
    const times = deadServer(probe)
    become('closed')
    await vi.advanceTimersByTimeAsync(60_000)
    const before = times.length
    setActive(false)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(times).toHaveLength(before)

    setActive(true)
    const back = Date.now()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(times[before] - back).toBeLessThanOrEqual(MONITOR_TICK_MS)
    // And with short pauses again
    expect(pauses(times.slice(before))).toEqual([3_000, 6_000])
})

it.each([
    ['the network comes back', 'closed'],
    ['the connection opens', 'open'],
] as const)('does not wait for the long pause when %s', async (_, status) => {
    const { become, probe } = monitor()
    deadServer(probe)
    become('closed')
    await vi.advanceTimersByTimeAsync(50_000)
    expect(isReachable()).toBe(false)

    probe.mockResolvedValue()
    useConnectivityStore.getState().setOnline(status === 'open')
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    useConnectivityStore.getState().setOnline(true)
    become(status)
    await vi.advanceTimersByTimeAsync(FIRST_PAUSE_MS + MONITOR_TICK_MS)
    expect(isReachable()).toBe(true)
})

it('shows the end of an offline time at once', async () => {
    monitor()
    useConnectivityStore.getState().setOnline(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(shown()).toBe('offline')
    useConnectivityStore.getState().setOnline(true)
    expect(shown()).toBe('hidden')
})

it('tells that the server refused the version of the app, until it stops', async () => {
    const isStale = () => useConnectionStateStore.getState().isStale
    const { become, stop } = monitor()
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(isStale()).toBe(false)
    become('stale')
    await vi.advanceTimersByTimeAsync(MONITOR_TICK_MS)
    expect(isStale()).toBe(true)
    expect(shown()).toBe('hidden')
    stop()
    expect(isStale()).toBe(false)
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
