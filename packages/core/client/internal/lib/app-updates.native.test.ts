import type { UpdateState } from '@ferrobase/client/updates'
import { onAppRestart } from '@tinycld/core/client/internal/lib/app-restart'
import {
    restartIntoUpdate,
    startAppUpdates,
    tryUpdateAgain,
} from '@tinycld/core/client/internal/lib/app-updates'
import { clientBuild } from '@tinycld/core/client/internal/lib/client-build'
import { useUpdateStateStore } from '@tinycld/core/client/internal/lib/stores/update-state-store'
import { log } from '@tinycld/core/client/lib/logger'
import { setActiveServer, useServersStore } from '@tinycld/core/client/lib/servers'
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import {
    createUpdates,
    type UpdatesDeps,
    URL_FILE,
} from '../../../../../node_modules/@ferrobase/client/src/updates-core'

const CURRENT: UpdateState = { status: 'current', updateId: 'a' }
const TOO_OLD: UpdateState = { status: 'refused', reason: 'update_app', message: 'Install it.' }
const FAILED: UpdateState = { status: 'offline', code: 'E_UPDATES_CHECK', usable: true }
const WAIT: UpdateState = {
    status: 'refused',
    reason: 'bad_update',
    message: 'Wait.',
    stale: true,
}

/** Stands in for `@ferrobase/client/updates`: it keeps the calls in order, and the test ends each one. */
const fake = vi.hoisted(() => ({
    calls: [] as string[],
    /** Fails the call of `connectUpdates`. */
    failures: [] as ((error: unknown) => void)[],
    /** Ends the call of `startGate`. */
    gates: [] as ((state: unknown) => void)[],
    /** Ends the call of `checkAfterStale`. */
    checks: [] as ((state: unknown) => void)[],
    disconnects: [] as (() => void)[],
    listeners: new Set<(state: unknown) => void>(),
    /** The last state of the module. */
    last: undefined as unknown,
    line: undefined as ((line: string) => void) | undefined,
}))

/** As the module: it tells its listeners nothing when the state is equal to the last one. */
const emit = vi.hoisted(() => (state: unknown) => {
    const isEqual = JSON.stringify(state) === JSON.stringify(fake.last)
    fake.last = state
    if (isEqual) return
    for (const listener of fake.listeners) listener(state)
})

vi.mock('@ferrobase/client/updates', () => ({
    connectUpdates: ({ server }: { server: string }) => {
        fake.calls.push(`connect ${server}`)
        return new Promise((_, reject) => fake.failures.push(reject))
    },
    startGate: () => {
        fake.calls.push('gate')
        return new Promise(resolve => fake.gates.push(resolve))
    },
    checkAfterStale: () => {
        fake.calls.push('check')
        return new Promise(resolve =>
            fake.checks.push(state => {
                emit(state)
                resolve(state)
            })
        )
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
    applyUpdate: async () => void fake.calls.push('apply'),
    running: { updateId: 'a' },
}))
vi.mock('one', () => ({ One: { Storage: localStorage } }))

const app = vi.hoisted(() => ({
    state: 'active',
    listeners: new Set<(state: string) => void>(),
}))
vi.mock('react-native', () => ({
    Platform: { OS: 'ios' },
    AppState: {
        get currentState() {
            return app.state
        },
        addEventListener: (_event: string, listener: (state: string) => void) => {
            app.listeners.add(listener)
            return { remove: () => app.listeners.delete(listener) }
        },
    },
}))
const moveApp = (state: 'active' | 'background') => {
    app.state = state
    for (const listener of app.listeners) listener(state)
}

/** Stands in for the `Db` of the signed-in user. */
const data = vi.hoisted(() => ({
    db: null as { connection: { status: () => string } } | null,
    reopens: 0,
    listeners: new Set<() => void>(),
}))
vi.mock('@tinycld/core/client/lib/data', () => ({
    currentDb: () => data.db,
    subscribeDb: (listener: () => void) => {
        data.listeners.add(listener)
        return () => data.listeners.delete(listener)
    },
    reopenStaleDb: () => {
        data.reopens += 1
    },
}))
/** Another `Db`: of another user or server, or the one that took the place of a refused one. */
function setDb(isSignedIn: boolean) {
    const status = { value: 'open' }
    data.db = isSignedIn ? { connection: { status: () => status.value } } : null
    for (const listener of data.listeners) listener()
    return status
}

const A = 'https://a.example.com'
const B = 'https://b.example.com'

const shown = () => useUpdateStateStore.getState().state
const turn = () => vi.advanceTimersByTimeAsync(0)
const checks = () => fake.calls.filter(call => call === 'check').length

function start(server: string | null) {
    useServersStore.setState({ servers: [], active: null })
    if (server !== null) setActiveServer(server)
    const stop = startAppUpdates()
    onTestFinished(stop)
    return stop
}

beforeEach(() => {
    vi.useFakeTimers()
    onTestFinished(() => {
        vi.useRealTimers()
    })
    fake.calls.length = 0
    fake.failures.length = 0
    fake.gates.length = 0
    fake.checks.length = 0
    fake.disconnects.length = 0
    fake.listeners.clear()
    fake.last = undefined
    data.db = null
    data.reopens = 0
    data.listeners.clear()
    app.state = 'active'
    app.listeners.clear()
    vi.restoreAllMocks()
})

test('it connects at the start, with the gate directly after it, and watches the foreground', () => {
    start(A)
    expect(fake.calls).toEqual([`connect ${A}`, 'gate', 'watch'])
})

test('each restart of the module is told before it', async () => {
    const told = vi.fn(() => fake.calls.push('told'))
    onTestFinished(onAppRestart(told))
    await restartIntoUpdate()
    expect(fake.calls).toEqual(['told', 'apply'])
    fake.line?.('check none')
    expect(told).toHaveBeenCalledOnce()

    // The real module, because its line is the only sign of a restart that a check begins after its download
    const calls: string[] = []
    const files = new Map([[URL_FILE, A]])
    const updates = createUpdates({
        native: {
            isEnabled: true,
            isEmbeddedLaunch: true,
            updateId: 'a',
            check: async () => ({ type: 'update', manifest: { id: 'b' } }),
            fetch: async () => ({ type: 'update', manifest: { id: 'b' } }),
            reload: async () => void calls.push('reload'),
        } as unknown as UpdatesDeps['native'],
        readFile: async name => files.get(name),
        writeFile: async (name, text) => void files.set(name, text),
        bytecodeVersion: 1,
        now: () => 0,
        wallNow: () => 0,
        log: line => {
            const before = told.mock.calls.length
            fake.line?.(line)
            if (told.mock.calls.length > before) calls.push('told')
        },
        timer: () => () => {},
        onForeground: () => () => {},
    })
    await updates.checkAfterStale()
    expect(calls).toEqual(['told', 'reload'])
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
    emit(WAIT)
    fake.gates[0]?.({ status: 'offline', code: 'E_UPDATES_BAD_UPDATE', usable: true })
    await turn()
    expect(shown()).toEqual(WAIT)
})

test('it logs a refusal one time, with its reason only', () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(log, 'info').mockImplementation(() => {})
    start(A)
    emit(TOO_OLD)
    emit(CURRENT)
    emit(TOO_OLD)
    expect(warn.mock.calls).toEqual([
        ['core.updates', 'an update of the app was refused', { reason: 'update_app' }],
    ])
    emit({ status: 'refused', reason: 'no_update', message: 'None.' })
    // A server with no native app is no failure, so it gives no report
    expect(warn).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledTimes(1)
})

test('no line and no error in the log names the server', async () => {
    const debug = vi.spyOn(log, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    start('https://a.example.com:8443')
    fake.line?.('url https://a.example.com:8443/ota/v1/production/hbc-98')
    fake.line?.('error code=E_UPDATES_CHECK message=no route to a.example.com:8443')
    fake.line?.('error code=E_UPDATES_CHECK message=A.example.com was not found')
    expect(debug.mock.calls.map(([, line]) => line)).toEqual([
        'url [address]',
        'error code=E_UPDATES_CHECK message=no route to [address]',
        'error code=E_UPDATES_CHECK message=[address] was not found',
    ])
    fake.failures[0]?.(Object.assign(new Error('no route to a.example.com'), { code: 'E_WRITE' }))
    await turn()
    expect(error).toHaveBeenCalledTimes(1)
    const [context, logged, extra] = error.mock.calls[0] ?? []
    expect(context).toBe('core.updates')
    expect(String(logged)).not.toContain('example')
    expect(extra).toEqual({ code: 'E_WRITE' })
})

test('after a failed connect it shows no result, which can be the one of the old server', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {})
    start(A)
    setActiveServer(B)
    fake.failures[1]?.(new Error('no space'))
    await turn()
    emit(TOO_OLD)
    fake.gates[1]?.(TOO_OLD)
    await turn()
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

describe('a connection that the server refused', () => {
    let status = { value: '' }

    /** The app runs with server A, and its connection is open. */
    function run() {
        const stop = start(A)
        status = setDb(true)
        emit(CURRENT)
        return stop
    }

    /**
     * The server closes the connection, and Ferrobase tells the app. The second time it is the connection that must take
     * the place of the first one, and `currentDb()` stays the same.
     */
    function refuse() {
        status.value = 'stale'
        clientBuild().onStale?.()
    }

    async function endCheck(state: UpdateState) {
        fake.checks.at(-1)?.(state)
        await turn()
    }

    test('tells the server the version and the platform', () => {
        expect(clientBuild()).toMatchObject({ build: 'a', platform: 'ios' })
    })

    test('opens again when this version is still the right one, which changes no state', async () => {
        run()
        refuse()
        expect(checks()).toBe(1)
        expect(data.reopens).toBe(0)
        await endCheck(CURRENT)
        expect(data.reopens).toBe(1)
    })

    test('waits longer after each further refusal, until a connection opens', async () => {
        run()
        refuse()
        await endCheck(CURRENT)
        for (const pause of [3_000, 6_000, 12_000, 24_000, 30_000, 30_000]) {
            const before = data.reopens
            refuse()
            await endCheck(CURRENT)
            await vi.advanceTimersByTimeAsync(pause - 1)
            expect(data.reopens).toBe(before)
            await vi.advanceTimersByTimeAsync(1)
            await endCheck(CURRENT)
            expect(data.reopens).toBe(before + 1)
        }
        const before = data.reopens
        status = setDb(true)
        refuse()
        await endCheck(CURRENT)
        expect(data.reopens).toBe(before + 1)
    })

    test('does nothing with the result for an old server or an old user', async () => {
        run()
        refuse()
        const endOld = fake.checks[0]
        setActiveServer(B)
        status = setDb(true)
        // The new one has its own check, also while the old one runs
        refuse()
        expect(checks()).toBe(2)
        endOld?.(CURRENT)
        await turn()
        expect(data.reopens).toBe(0)
        await endCheck(CURRENT)
        expect(data.reopens).toBe(1)
    })

    test('a pause ends with the user', async () => {
        run()
        refuse()
        await endCheck(FAILED)
        setDb(false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(checks()).toBe(1)
    })

    test('opens again when the operator withdrew the update that failed here', async () => {
        run()
        refuse()
        await endCheck(WAIT)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(checks()).toBe(1)
        expect(data.reopens).toBe(0)
        // The check of the module, when the app comes to the front
        emit(CURRENT)
        expect(data.reopens).toBe(1)
    })

    test('looks again after a check that failed, only with the app in the front', async () => {
        run()
        refuse()
        await endCheck(FAILED)
        await vi.advanceTimersByTimeAsync(3_000)
        expect(checks()).toBe(2)
        await endCheck(FAILED)
        moveApp('background')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(checks()).toBe(2)
        moveApp('active')
        expect(checks()).toBe(3)
        await endCheck(CURRENT)
        expect(data.reopens).toBe(1)
    })

    test.each([
        'no_update',
        'server_error',
    ] as const)('looks again after the answer %s, which the server can correct', async reason => {
        vi.spyOn(log, 'warn').mockImplementation(() => {})
        run()
        refuse()
        await endCheck({ status: 'refused', reason, message: 'None.' })
        await vi.advanceTimersByTimeAsync(3_000)
        expect(checks()).toBe(2)
        await endCheck(CURRENT)
        expect(data.reopens).toBe(1)
    })

    test('tells the notice of the first check only, so its text stays during the later ones', async () => {
        const isFirstCheck = () => useUpdateStateStore.getState().isFirstCheck
        const stop = run()
        expect(isFirstCheck()).toBe(false)
        refuse()
        expect(isFirstCheck()).toBe(true)
        await endCheck(FAILED)
        expect(isFirstCheck()).toBe(false)
        await vi.advanceTimersByTimeAsync(3_000)
        expect(checks()).toBe(2)
        expect(isFirstCheck()).toBe(false)
        await endCheck(CURRENT)
        // The connection that must take the place of the first one is refused too
        refuse()
        expect(checks()).toBe(3)
        expect(isFirstCheck()).toBe(false)
        // Another user, with an open connection
        status = setDb(true)
        // The late end of the old check says nothing about the new one
        const endOld = fake.checks.at(-1)
        refuse()
        endOld?.(FAILED)
        await turn()
        expect(isFirstCheck()).toBe(true)
        stop()
        expect(isFirstCheck()).toBe(false)
    })

    test('a press during a check waits for that check', async () => {
        run()
        refuse()
        await endCheck(FAILED)
        await vi.advanceTimersByTimeAsync(3_000)
        const isDone = vi.fn()
        void tryUpdateAgain().then(isDone)
        await turn()
        expect(checks()).toBe(2)
        expect(isDone).not.toHaveBeenCalled()
        await endCheck(FAILED)
        expect(isDone).toHaveBeenCalled()
    })

    test('looks again at once when the user asks', async () => {
        run()
        refuse()
        await endCheck(FAILED)
        const isDone = vi.fn()
        void tryUpdateAgain().then(isDone)
        expect(checks()).toBe(2)
        await turn()
        expect(isDone).not.toHaveBeenCalled()
        await endCheck(CURRENT)
        expect(isDone).toHaveBeenCalled()
        expect(data.reopens).toBe(1)
        // The pause of the first check is gone
        await vi.advanceTimersByTimeAsync(60_000)
        expect(checks()).toBe(2)
    })

    test('connects to the server first when that failed before', async () => {
        vi.spyOn(log, 'error').mockImplementation(() => {})
        run()
        fake.failures[0]?.(new Error('no space'))
        await turn()
        refuse()
        // A check now would ask the server that the module knows from before
        expect(fake.calls.at(-1)).toBe(`connect ${A}`)
        expect(checks()).toBe(0)
    })

    test('sees a connection that the server refused before the root layout was there', () => {
        setDb(true).value = 'stale'
        start(A)
        expect(checks()).toBe(1)
    })

    test('the end of the app ends the tries', async () => {
        const stop = run()
        refuse()
        await endCheck(FAILED)
        stop()
        await vi.advanceTimersByTimeAsync(60_000)
        refuse()
        expect(checks()).toBe(1)
        expect(app.listeners.size).toBe(0)
    })
})
