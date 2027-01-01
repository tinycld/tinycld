// @vitest-environment happy-dom
import type { NotifyInput } from '@tinycld/core/client/lib/notify'
import { beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest'

// The events of a fictional package, as a package adds its own. The types see them in each file of core.
declare module '@tinycld/core/client/lib/notify/events' {
    interface NotificationEvents {
        'gizmos.widget_broke': { id: string }
        'gizmos.widget_ready': { id: string }
    }
}

interface Given {
    slot: string
    package: string
    load: () => Promise<{ default: unknown }>
}
interface User {
    userId: string
    connection: { call: ReturnType<typeof vi.fn> }
}

const app = vi.hoisted(() => ({ entries: [] as Given[], user: null as User | null }))

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => (name === 'core.notifyEvents' ? app.entries : []),
}))
vi.mock('@tinycld/core/client/lib/data', () => ({
    currentDb: () => app.user,
    subscribeDb: () => () => {},
}))

const EVENTS = {
    'gizmos.widget_broke': { channels: ['toast'], variant: 'warning' },
    'gizmos.widget_ready': {
        channels: ['toast', 'bell'],
        variant: 'success',
        type: 'gizmos_ready',
    },
}
const give = (load: Given['load'], name = 'gizmos'): Given => ({
    slot: 'core.notifyEvents',
    package: name,
    load,
})
const loaded = (events: unknown, name?: string) => give(async () => ({ default: events }), name)
const signIn = (userId = 'u1'): User => ({ userId, connection: { call: vi.fn(async () => ({})) } })

let logged: ReturnType<typeof vi.spyOn>
let FerrobaseError: typeof import('@ferrobase/client').FerrobaseError

beforeEach(async () => {
    // The events that are loaded stay for the life of the app. The modules below must be those of the new start
    vi.resetModules()
    app.entries = [loaded(EVENTS)]
    app.user = signIn()
    ;({ FerrobaseError } = await import('@ferrobase/client'))
    const { log } = await import('@tinycld/core/client/lib/logger')
    logged = vi.spyOn(log, 'error').mockImplementation(() => {})
    return () => vi.restoreAllMocks()
})

/** A start of the app. */
async function start({ isLoaded = true } = {}) {
    const { notify } = await import('@tinycld/core/client/lib/notify')
    const { loadNotifyEvents } = await import(
        '@tinycld/core/client/internal/lib/notify/events-store'
    )
    const { useToastStore } = await import('@tinycld/core/client/lib/stores/toast-store')
    if (isLoaded) await loadNotifyEvents()
    const toasts = () => useToastStore.getState().toasts
    return { notify, loadNotifyEvents, toasts }
}

const broke = { event: 'gizmos.widget_broke', title: 'Broke', data: { id: 'w1' } } as const
const ready = {
    event: 'gizmos.widget_ready',
    title: 'Ready',
    body: 'The widget is ready.',
    path: '/a/gizmos/w1',
    data: { id: 'w1' },
} as const

describe('the message', () => {
    test('an event of core shows at once, with its variant and for 4 s', async () => {
        const { notify, toasts } = await start({ isLoaded: false })
        const data = { operation: 'gizmos.create', error: 'no' }
        notify.emit({ event: 'mutation.error', title: 'Not saved', body: 'Try again.', data })
        expect(toasts()).toMatchObject([
            { title: 'Not saved', body: 'Try again.', variant: 'error', duration: 4000 },
        ])
    })

    test('an event of a package shows with the variant of the package, and asks for no row', async () => {
        const { notify, toasts } = await start()
        notify.emit({ ...broke, durationMs: 8000 })
        expect(toasts()).toMatchObject([{ title: 'Broke', variant: 'warning', duration: 8000 }])
        expect(app.user?.connection.call).not.toHaveBeenCalled()
        expect(logged).not.toHaveBeenCalled()
    })

    test('the types know the data of an event of a package', () => {
        expectTypeOf<NotifyInput<'gizmos.widget_broke'>['data']>().toExtend<
            { id: string } | undefined
        >()
    })
})

describe('the row for the bell', () => {
    test('the server makes it, for the package and the type of the event', async () => {
        const { notify, toasts } = await start()
        notify.emit(ready)
        expect(toasts()).toHaveLength(1)
        expect(app.user?.connection.call).toHaveBeenCalledExactlyOnceWith('core.notifySelf', {
            package: 'gizmos',
            type: 'gizmos_ready',
            title: 'Ready',
            body: 'The widget is ready.',
            path: '/a/gizmos/w1',
            details: { id: 'w1' },
        })
    })

    test('with no user there is only the message', async () => {
        app.user = null
        const { notify, toasts } = await start()
        notify.emit(ready)
        expect(toasts()).toHaveLength(1)
        expect(logged).not.toHaveBeenCalled()
    })

    test('a refusal is in the log, and the message stays', async () => {
        const { notify, toasts } = await start()
        app.user?.connection.call.mockRejectedValue(new FerrobaseError('rejected', 'no'))
        notify.emit(ready)
        await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce())
        expect(toasts()).toHaveLength(1)
    })

    test('no network and the end of the session are no defect', async () => {
        const { notify } = await start()
        const { log } = await import('@tinycld/core/client/lib/logger')
        const noted = vi.spyOn(log, 'info').mockImplementation(() => {})
        const call = app.user?.connection.call
        call?.mockRejectedValueOnce(new FerrobaseError('closed', 'signed out'))
        call?.mockRejectedValueOnce(new FerrobaseError('offline', 'no network'))
        notify.emit(ready)
        notify.emit(ready)
        // The second refusal is in the log, so the first one is handled
        await vi.waitFor(() => expect(noted).toHaveBeenCalledOnce())
        expect(call).toHaveBeenCalledTimes(2)
        expect(logged).not.toHaveBeenCalled()
    })
})

describe('an event whose package is not loaded yet', () => {
    test('waits for the load', async () => {
        const { notify, toasts } = await start({ isLoaded: false })
        notify.emit(broke)
        expect(toasts()).toEqual([])
        await vi.waitFor(() => expect(toasts()).toMatchObject([{ variant: 'warning' }]))
    })

    test('does not show for the next user', async () => {
        const { notify, loadNotifyEvents, toasts } = await start({ isLoaded: false })
        notify.emit(broke)
        app.user = signIn('u2')
        await loadNotifyEvents()
        await Promise.resolve()
        expect(toasts()).toEqual([])
    })

    test('shows also when the load fails, and the failure is in the log', async () => {
        app.entries = [
            give(async () => {
                throw new Error('no file')
            }),
        ]
        const { notify, toasts } = await start()
        expect(logged).toHaveBeenCalledWith('core.slot', expect.any(Error), {
            slot: 'core.notifyEvents',
            package: 'gizmos',
        })
        notify.emit(broke)
        await vi.waitFor(() => expect(toasts()).toMatchObject([{ title: 'Broke' }]))
    })

    test('a later load tries only the entries that failed', async () => {
        const other = loaded({ 'cogs.done': { channels: ['toast'], variant: 'info' } }, 'cogs')
        other.load = vi.fn(other.load)
        const load = vi.fn(async () => ({ default: EVENTS as unknown }))
        load.mockRejectedValueOnce(new Error('no file'))
        app.entries = [other, give(load)]
        const { loadNotifyEvents, notify, toasts } = await start()
        await loadNotifyEvents()
        expect(other.load).toHaveBeenCalledOnce()
        notify.emit(broke)
        expect(toasts()).toMatchObject([{ variant: 'warning' }])
    })
})

test.each([
    ['an event of another package', { 'cogs.done': EVENTS['gizmos.widget_broke'] }],
    ['an event of core', { 'mutation.error': EVENTS['gizmos.widget_broke'] }],
    ['an unknown channel', { 'gizmos.a': { channels: ['mail'], variant: 'info' } }],
    ['the bell with no type', { 'gizmos.a': { channels: ['bell'], variant: 'info' } }],
    ['no object', undefined],
])('an entry with %s is left out, and the others stay', async (_name, events) => {
    app.entries = [loaded(events), loaded(EVENTS)]
    const { notify, toasts } = await start()
    expect(logged).toHaveBeenCalledOnce()
    notify.emit(broke)
    expect(toasts()).toMatchObject([{ variant: 'warning' }])
})
