import type { UpdateState } from '@ferrobase/client/updates'
import { startAppUpdates } from '@tinycld/core/client/internal/lib/app-updates'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import { log } from '@tinycld/core/client/lib/logger'
import { setActiveServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const CURRENT: UpdateState = { status: 'current', updateId: 'a' }
const TOO_OLD: UpdateState = { status: 'refused', reason: 'update_app', message: 'Install it.' }

/** Stands in for `@ferrobase/client/updates`: it keeps the calls in order, and the test ends each one. */
const fake = vi.hoisted(() => ({
    calls: [] as string[],
    /** Fails the call of `connectUpdates`. */
    failures: [] as ((error: unknown) => void)[],
    /** Ends the call of `startGate`. */
    gates: [] as ((state: unknown) => void)[],
    disconnects: [] as (() => void)[],
    listeners: new Set<(state: unknown) => void>(),
    /** The last state of the module. */
    last: undefined as unknown,
    line: undefined as ((line: string) => void) | undefined,
}))

vi.mock('@ferrobase/client/updates', () => ({
    connectUpdates: ({ server }: { server: string }) => {
        fake.calls.push(`connect ${server}`)
        return new Promise((_, reject) => fake.failures.push(reject))
    },
    startGate: () => {
        fake.calls.push('gate')
        return new Promise(resolve => fake.gates.push(resolve))
    },
    disconnectUpdates: () => {
        fake.calls.push('disconnect')
        return new Promise<void>(resolve => fake.disconnects.push(resolve))
    },
    subscribe: (listener: (state: unknown) => void) => {
        fake.listeners.add(listener)
        return () => fake.listeners.delete(listener)
    },
    updateState: () => fake.last,
    watchForeground: () => {
        fake.calls.push('watch')
        return () => fake.calls.push('unwatch')
    },
    setUpdatesLog: (line: (text: string) => void) => {
        fake.line = line
    },
    applyUpdate: async () => {},
    running: { updateId: '' },
}))
vi.mock('one', () => ({ One: { Storage: localStorage } }))
const reopenStaleDb = vi.hoisted(() => vi.fn())
vi.mock('@tinycld/core/client/lib/data', () => ({ reopenStaleDb }))

const A = 'https://a.example.com'
const B = 'https://b.example.com'

const shown = () => useUpdateStateStore.getState().state
const turn = () => new Promise<void>(resolve => setTimeout(resolve))
const emit = (state: UpdateState) => {
    fake.last = state
    for (const listener of fake.listeners) listener(state)
}

function start(server: string | null) {
    useServersStore.setState({ servers: [], active: null })
    if (server !== null) setActiveServer(server)
    const stop = startAppUpdates()
    onTestFinished(stop)
    return stop
}

beforeEach(() => {
    fake.calls.length = 0
    fake.failures.length = 0
    fake.gates.length = 0
    fake.disconnects.length = 0
    fake.listeners.clear()
    reopenStaleDb.mockClear()
    vi.restoreAllMocks()
})

test('it connects at the start, with the gate directly after it, and watches the foreground', () => {
    start(A)
    expect(fake.calls).toEqual([`connect ${A}`, 'gate', 'watch'])
})

test('with no server it disconnects and watches nothing', () => {
    start(null)
    expect(fake.calls).toEqual(['disconnect'])
})

test('a switch connects to the new server and drops the state of the old one', async () => {
    start(A)
    emit(TOO_OLD)
    expect(shown()).toEqual(TOO_OLD)

    setActiveServer(B)
    expect(fake.calls.slice(3)).toEqual([`connect ${B}`, 'gate'])
    expect(shown()).toBeNull()
    // The check of A ends late, with the last state of the module
    fake.gates[0]?.(TOO_OLD)
    await turn()
    expect(shown()).toBeNull()
    // The module calls no listener when the state of B is equal to the one of A
    fake.gates[1]?.(TOO_OLD)
    await turn()
    expect(shown()).toEqual(TOO_OLD)
})

test('a quick switch there and back ends with the first server', async () => {
    start(A)
    setActiveServer(B)
    setActiveServer(A)
    const connects = fake.calls.filter(call => call.startsWith('connect'))
    expect(connects).toEqual([`connect ${A}`, `connect ${B}`, `connect ${A}`])
    fake.last = CURRENT
    fake.gates[2]?.(CURRENT)
    fake.gates[1]?.(TOO_OLD)
    fake.gates[0]?.(TOO_OLD)
    await turn()
    expect(shown()).toEqual(CURRENT)
})

test('a server that comes while the app disconnects waits for the end of that', async () => {
    start(A)
    setActiveServer(null)
    expect(fake.calls.slice(3)).toEqual(['unwatch', 'disconnect'])
    setActiveServer(B)
    setActiveServer(A)
    expect(fake.calls).toHaveLength(5)
    fake.disconnects[0]?.()
    await turn()
    expect(fake.calls.slice(5)).toEqual([`connect ${A}`, 'gate', 'watch'])
})

test('the end of the check at the start does not hide a newer state', async () => {
    start(A)
    // The server closes the connection during the check, so the module gives "wait" before the gate ends
    const wait: UpdateState = {
        status: 'refused',
        reason: 'bad_update',
        message: 'Wait.',
        stale: true,
    }
    emit(wait)
    fake.gates[0]?.({ status: 'offline', code: 'E_UPDATES_BAD_UPDATE', usable: true })
    await turn()
    expect(shown()).toEqual(wait)
})

test('the connection opens again when the server names the version that runs', () => {
    start(A)
    emit({ status: 'refused', reason: 'bad_update', message: 'Wait.', stale: true })
    expect(reopenStaleDb).not.toHaveBeenCalled()
    emit(CURRENT)
    expect(reopenStaleDb).toHaveBeenCalledTimes(1)
})

test('it logs a refusal one time, with its reason only, and no address of a line', () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const debug = vi.spyOn(log, 'debug').mockImplementation(() => {})
    start(A)
    emit(TOO_OLD)
    emit(CURRENT)
    emit(TOO_OLD)
    expect(warn.mock.calls).toEqual([
        ['core.updates', 'an update of the app was refused', { reason: 'update_app' }],
    ])
    const info = vi.spyOn(log, 'info').mockImplementation(() => {})
    emit({ status: 'refused', reason: 'no_update', message: 'None.' })
    // A server with no native app is no failure, so it gives no report
    expect(warn).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledTimes(1)
    fake.line?.(`url ${A}/ota/v1/production/hbc-98`)
    expect(debug.mock.calls).toEqual([['core.updates', 'url [address]']])
})

test('a failure of the module is in the log and shows no notice', async () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    start(A)
    const failure = new Error('no space')
    fake.failures[0]?.(failure)
    await turn()
    expect(error).toHaveBeenCalledWith('core.updates', failure)
    expect(shown()).toBeNull()
})

test('the end stops the watch and follows no server', () => {
    const stop = start(A)
    stop()
    setActiveServer(B)
    emit(CURRENT)
    expect(fake.calls).toEqual([`connect ${A}`, 'gate', 'watch', 'unwatch'])
    expect(shown()).toBeNull()
})
