// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { createFerrobaseContext, FerrobaseProvider, usePackage } from '@ferrobase/client/react'
import { eq, type InitialQueryBuilder } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { act, cleanup, getConfig, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { atomic, useMutation, useStagedMutation } from '@tinycld/core/client/lib/mutations'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

let server: TestServer
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

// While true, no message of the server arrives. A save on the wire then has no answer when the test closes the `Db`:
// a socket can still get one between its close and the answer of the server to the close.
let isServerSilent = false

class SilentSocket extends WebSocket {
    constructor(url: string) {
        super(url)
        // The first listener, so it runs before the one of the connection
        this.addEventListener('message', event => {
            if (isServerSilent) event.stopImmediatePropagation()
        })
    }
}

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    // An admin: the tests of the writes use `settings`, which a member cannot write
    const { id, token } = await server.signIn({ role: 'admin' })
    // `connect` also takes a function that gives the token, so the test needs no sign-in of the client
    isServerSilent = false
    vi.stubGlobal('WebSocket', SilentSocket)
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    db.close()
    stopNotices()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** Waits until `write` was called. */
async function untilCalled({ mock }: { mock: { calls: unknown[] } }): Promise<void> {
    for (let turn = 0; turn < 100 && mock.calls.length === 0; turn++) await Promise.resolve()
    expect(mock.calls).toHaveLength(1)
}
const render = <T>(hook: () => T) => renderLiveHook(hook, { db })

/** As `until` of `renderLiveHook`, for a condition that is no value of the hook, so no render tells of it. */
const eventually = (check: () => void) => getConfig().asyncWrapper(() => untilPasses(check))

const settingsOf = () => db.context.collection({ package: 'core', collection: schema.settings })
const setting = (app: string, name: string) => ({ id: newId(), app, name, value: null })

describe('useMutation', () => {
    test('waits for each transaction of a generator, also of a wrapped one', async () => {
        const settings = settingsOf()
        function* save(app: string) {
            yield settings.insert(setting(app, 'first'))
            yield settings.insert(setting(app, 'second'))
            return app
        }
        const wrapped = (app: string) => save(app)
        for (const mutationFn of [save, wrapped]) {
            const { result } = render(() => useMutation({ mutationFn }))
            const app = newId()
            await act(async () => {
                expect(await result.current.mutateAsync(app)).toBe(app)
            })
        }
    })

    test('waits for the transaction of atomic', async () => {
        const settings = settingsOf()
        const { result } = render(() =>
            useMutation({
                mutationFn: (name: string) =>
                    atomic(() => {
                        settings.insert(setting('hook-atomic', name))
                    }),
            })
        )
        await act(async () => {
            await result.current.mutateAsync('taken')
            await expect(result.current.mutateAsync('taken')).rejects.toMatchObject({
                code: 'conflict',
            })
        })
        expect(notices).toHaveLength(1)
        expect(notices[0].title).toBe('Something went wrong')
    })

    test('with no onError, a failure is a message and an error in the log', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { result, until } = render(() =>
            useMutation({
                mutationKey: ['notes', 'save'],
                mutationFn: async () => {
                    throw new Error('boom')
                },
            })
        )
        act(() => result.current.mutate())
        await until(({ isError }) => expect(isError).toBe(true))
        const operation = 'notes.save'
        const body = 'An unexpected error occurred'
        expect(notices).toEqual([{ title: 'Something went wrong', body, operation }])
        const [, error] = logged.mock.calls[0]
        expect(error).toMatchObject({ message: 'boom' })
        expect(logged.mock.calls).toEqual([['[mutation.error]', error, { operation }]])
    })

    test('a mutation that tries again gives one message, after the last try', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const noticesAtStart: number[] = []
        const mutationFn = async () => {
            noticesAtStart.push(notices.length)
            throw new UserError('Your list is full.')
        }
        const { result, until } = render(() => useMutation({ retry: 2, retryDelay: 1, mutationFn }))
        act(() => result.current.mutate())
        await until(({ isError }) => expect(isError).toBe(true))
        expect(noticesAtStart).toEqual([0, 0, 0])
        expect(notices.map(({ body }) => body)).toEqual(['Your list is full.'])
        expect(logged).toHaveBeenCalledTimes(1)
    })

    test('a cancel of the user gives no message and no line in the log', async () => {
        const lines = (['info', 'warn', 'error'] as const).map(level =>
            vi.spyOn(console, level).mockImplementation(() => {})
        )
        const { result, until } = render(() =>
            useMutation({ mutationFn: () => Promise.reject(AbortSignal.abort().reason) })
        )
        act(() => result.current.mutate())
        await until(({ isError }) => expect(isError).toBe(true))
        expect(notices).toEqual([])
        for (const line of lines) expect(line).not.toHaveBeenCalled()
    })

    test('without the network, the message says why, and the log has no error', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        useConnectivityStore.setState({ isOnline: false })
        const { result, until } = render(() =>
            useMutation({ mutationFn: () => Promise.reject(new TypeError('Failed to fetch')) })
        )
        act(() => result.current.mutate())
        await until(({ isError }) => expect(isError).toBe(true))
        useConnectivityStore.setState({ isOnline: true })
        expect(notices[0]).toMatchObject({
            title: "Your change wasn't saved",
            body: "You're offline — changes can't be saved right now",
        })
        expect(logged).not.toHaveBeenCalled()
    })

    // A write that had not left the device ends with another code than one that was on the wire
    test.each([
        { code: 'offline', isSent: false },
        { code: 'unknown_outcome', isSent: true },
    ])('a save that a close ends with $code is no message for the next user', async params => {
        const { status } = db.connection
        if (params.isSent) await eventually(() => expect(status()).toBe('open'))
        else expect(status()).not.toBe('open')
        const write = vi.spyOn(db.connection, 'write')
        const settings = settingsOf()
        const { result, until } = render(() =>
            useMutation({
                mutationFn: function* () {
                    yield settings.insert(setting('closing', params.code))
                },
            })
        )
        isServerSilent = true
        act(() => result.current.mutate())
        await untilCalled(write)
        db.close()
        await until(({ isError }) => expect(isError).toBe(true))
        await expect(write.mock.results[0].value).rejects.toMatchObject({ code: params.code })
        // The `onError` of a screen can also see that the session ended
        expect(result.current.error).toMatchObject({ code: 'other_user' })
        expect(notices).toEqual([])
    })

    test('an answer that comes after the close does not reach the old screen', async () => {
        const settings = settingsOf()
        let answers = 0
        let letAnswerIn = () => {}
        const held = new Promise<void>(resolve => {
            letAnswerIn = resolve
        })
        const send = db.connection.write.bind(db.connection)
        vi.spyOn(db.connection, 'write').mockImplementation(async (...args) => {
            await send(...args)
            answers += 1
            await held
        })
        const onSuccess = vi.fn()
        const onError = vi.fn()
        const { result, until } = render(() => ({
            save: useMutation({
                mutationFn: function* () {
                    yield settings.insert(setting('late', 'plain'))
                },
                onSuccess,
                onError,
            }),
            staged: useStagedMutation({
                scope: { id: 'late' },
                stage: () => {
                    settings.insert(setting('late', 'staged'))
                },
                onSuccess,
                onError,
            }),
        }))
        act(() => {
            result.current.save.mutate()
            result.current.staged.mutate()
        })
        await eventually(() => expect(answers).toBe(2))
        db.close()
        letAnswerIn()
        await until(({ save }) => expect(save.isPending).toBe(false))
        await until(({ staged }) => expect(staged.isPending).toBe(false))
        expect(onSuccess).not.toHaveBeenCalled()
        expect(onError.mock.calls.map(([error]) => error.code)).toEqual([
            'other_user',
            'other_user',
        ])
        expect(notices).toEqual([])
    })

    test('a save that waits for its turn, or for its next try, does not start after the close', async () => {
        const started: string[] = []
        let end = () => {}
        const held = new Promise<void>(resolve => {
            end = resolve
        })
        const { result } = render(() => ({
            queued: useMutation({
                scope: { id: 'queue' },
                mutationFn: async (text: string) => {
                    started.push(text)
                    await held
                },
            }),
            again: useMutation({
                retry: 1,
                retryDelay: () => 1,
                mutationFn: async () => {
                    started.push('try')
                    await held
                    throw new UserError('Try again.')
                },
            }),
        }))
        let calls: Promise<unknown>[] = []
        act(() => {
            const { queued, again } = result.current
            calls = [
                queued.mutateAsync('first'),
                queued.mutateAsync('second'),
                again.mutateAsync(),
            ].map(call => call.catch((error: unknown) => error))
        })
        await eventually(() => expect(started).toEqual(['first', 'try']))
        db.close()
        end()
        const errors = await act(() => Promise.all(calls))
        for (const error of errors) expect(error).toMatchObject({ code: 'other_user' })
        expect(started).toEqual(['first', 'try'])
        expect(notices).toEqual([])
    })

    test('a finished mutation leaves nothing of its values in memory', async () => {
        const { result, unmount } = render(() =>
            useMutation({ mutationFn: async (_password: string) => {} })
        )
        await act(() => result.current.mutateAsync('secret'))
        unmount()
        await eventually(() => expect(db.queryClient.getMutationCache().getAll()).toEqual([]))
    })

    test('its own onError replaces the message and the log', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const onError = vi.fn()
        const { result } = render(() =>
            useMutation({ mutationFn: () => Promise.reject(new Error('boom')), onError })
        )
        act(() => result.current.mutate())
        await eventually(() => expect(onError).toHaveBeenCalledTimes(1))
        expect(notices).toEqual([])
        expect(logged).not.toHaveBeenCalled()
    })
})

test('useServerActionState disables a control while the server cannot be reached', () => {
    const own = { isDisabled: false, accessibilityHint: 'Removes the member' }
    const { result } = render(() => [
        useServerActionState(own),
        useServerActionState({ isDisabled: true }),
        useServerActionState(),
    ])
    const untouched = { isDisabled: false, accessibilityHint: undefined }
    expect(result.current).toEqual([own, { ...untouched, isDisabled: true }, untouched])
    act(() => useConnectivityStore.setState({ isServerReachable: false }))
    const blocked = {
        isDisabled: true,
        accessibilityHint: "Can't reach the server — changes can't be saved right now",
    }
    expect(result.current).toEqual([blocked, blocked, blocked])
    act(() => useConnectivityStore.setState({ isServerReachable: true }))
    expect(result.current[0]).toEqual(own)
})

describe('useStagedMutation', () => {
    function renderStaged(app: string, onError?: (error: Error) => void) {
        return render(() => {
            const settings = usePackage('core').collection(schema.settings)
            const { data } = useLiveQuery(q =>
                q.from({ row: settings }).where(({ row }) => eq(row.app, app))
            )
            const create = useStagedMutation({
                scope: { id: app },
                stage: (name: string) => {
                    settings.insert(setting(app, name))
                    return name
                },
                onError,
            })
            return { names: data?.map(row => row.name).sort(), create }
        })
    }

    test('the rows of all calls show at once, and the server gets the calls in order', async () => {
        const { result, until } = renderStaged('staged')
        await until(({ names }) => expect(names).toEqual([]))
        const write = vi.spyOn(db.connection, 'write')
        let calls: Promise<string>[] = []
        act(() => {
            calls = ['b', 'a'].map(name => result.current.create.mutateAsync(name))
        })
        expect(result.current.names).toEqual(['a', 'b'])
        await act(async () => expect(await Promise.all(calls)).toEqual(['b', 'a']))
        const sent = write.mock.calls.map(([ops]) => ops[0])
        expect(sent).toMatchObject([{ row: { name: 'b' } }, { row: { name: 'a' } }])
        expect(result.current.names).toEqual(['a', 'b'])
    })

    test('a call that fails takes back its own row, and the next one goes on', async () => {
        const onError = vi.fn()
        const { result, until } = renderStaged('staged-failure', onError)
        await until(({ names }) => expect(names).toEqual([]))
        let calls: Promise<string>[] = []
        act(() => {
            // The server refuses an empty name
            calls = ['', 'good'].map(name => result.current.create.mutateAsync(name))
        })
        expect(result.current.names).toEqual(['', 'good'])
        await act(async () => {
            await expect(calls[0]).rejects.toMatchObject({ code: 'rule_denied' })
            await expect(calls[1]).resolves.toBe('good')
        })
        expect(result.current.names).toEqual(['good'])
        expect(onError).toHaveBeenCalledTimes(1)
    })

    test('the calls that wait reject when the Db closes, and no message shows', async () => {
        const { result, until } = renderStaged('staged-close')
        await eventually(() => expect(db.connection.status()).toBe('open'))
        await until(({ names }) => expect(names).toEqual([]))
        const write = vi.spyOn(db.connection, 'write')
        isServerSilent = true
        let calls: Promise<unknown>[] = []
        act(() => {
            calls = ['a', 'b', 'c'].map(name =>
                result.current.create.mutateAsync(name).catch((error: unknown) => error)
            )
        })
        await untilCalled(write)
        // The calls after the first one wait for their turn
        const mutations = db.queryClient.getMutationCache().getAll()
        expect(mutations.filter(({ state }) => state.isPaused)).toHaveLength(2)
        db.close()
        const errors = await act(() => Promise.all(calls))
        for (const error of errors) expect(error).toMatchObject({ code: 'other_user' })
        // The first one was on the wire, the others had not left
        await expect(write.mock.results[0].value).rejects.toMatchObject({ code: 'unknown_outcome' })
        expect(settingsOf().size).toBe(0)
        expect(notices).toEqual([])
    }, 5_000)
})

describe('the hooks that read', () => {
    test('useMyLiveQuery gives the id of the user, and a changed value runs the query again', async () => {
        const settings = settingsOf()
        await atomic(() => {
            settings.insert(setting('mine', db.userId))
            settings.insert(setting('mine-too', db.userId))
        }).when('settled')
        for (const isKeyed of [false, true]) {
            const { rerender, until } = renderLiveHook(
                ({ app }: { app: string }) =>
                    useMyLiveQuery(
                        (q, { userId }) =>
                            q
                                .from({ row: settings })
                                .where(({ row }) => eq(row.name, userId))
                                .where(({ row }) => eq(row.app, app)),
                        isKeyed ? { queryKey: ['settings', app] } : undefined
                    ),
                { db, initialProps: { app: 'mine' } }
            )
            const untilApps = (apps: string[]) =>
                until(({ data }) => expect(data?.map(row => row.app)).toEqual(apps))
            await untilApps(['mine'])
            rerender({ app: 'mine-too' })
            await untilApps(['mine-too'])
        }
    })

    // The reason for the lint rule `live-query-key`
    test('with a key, a render does not build the query again, and with none it keeps its subscription', async () => {
        const RENDERS = 5
        const settings = settingsOf()
        const subscribe = vi.spyOn(db.connection, 'subscribe')
        for (const { queryKey, builds } of [
            { queryKey: ['no-app'], builds: 1 },
            { queryKey: undefined, builds: 1 + RENDERS },
        ]) {
            const query = vi.fn((q: InitialQueryBuilder) =>
                q.from({ row: settings }).where(({ row }) => eq(row.app, 'none'))
            )
            const { result, rerender, until, unmount } = renderLiveHook(
                () => useLiveQuery({ queryKey, query }),
                { db }
            )
            await until(({ isReady }) => expect(isReady).toBe(true))
            const { collection } = result.current
            query.mockClear()
            subscribe.mockClear()
            for (let render = 0; render < RENDERS; render++) rerender()
            expect(query).toHaveBeenCalledTimes(builds - 1)
            expect(result.current.collection).toBe(collection)
            expect(subscribe).not.toHaveBeenCalled()
            unmount()
        }
    })

    // An empty id is a real value: it matches the rows whose relation is empty
    test('useMyLiveQuery asks for nothing while the user is not known', async () => {
        const settings = settingsOf()
        const subscribe = vi.spyOn(db.connection, 'subscribe')
        const queryFn = vi.fn((q: InitialQueryBuilder, { userId }: { userId: string }) =>
            q.from({ row: settings }).where(({ row }) => eq(row.name, userId))
        )
        for (const userId of [null, '']) {
            const value = createFerrobaseContext(db.connection, userId)
            const { result } = renderHook(() => useMyLiveQuery(queryFn), {
                wrapper: ({ children }: { children: ReactNode }) =>
                    createElement(FerrobaseProvider, { value }, children),
            })
            expect(result.current).toMatchObject({ data: undefined, isEnabled: false })
        }
        expect(queryFn).not.toHaveBeenCalled()
        expect(subscribe).not.toHaveBeenCalled()
    })

    test('useRecord follows its id and the row, and an empty id asks for nothing', async () => {
        const settings = settingsOf()
        const first = setting('record', 'first')
        const second = setting('record', 'second')
        await atomic(() => {
            settings.insert([first, second])
        }).when('settled')
        const { result, rerender, until } = renderLiveHook(
            ({ id }: { id: string }) => useRecord(settings, id),
            { db, initialProps: { id: '' } }
        )
        expect(result.current).toEqual({ record: undefined, isLoading: false })
        rerender({ id: first.id })
        await until(({ record }) => expect(record?.name).toBe('first'))
        rerender({ id: second.id })
        await until(({ record }) => expect(record?.name).toBe('second'))
        await act(async () => {
            const change = settings.update(second.id, draft => {
                draft.name = 'changed'
            })
            await change.when('settled')
        })
        expect(result.current.record?.name).toBe('changed')
    })

    test('useCurrentRole gives the role when it is ready', async () => {
        const { result, until } = render(() => useCurrentRole())
        expect(result.current).toMatchObject({ role: null, isReady: false })
        await until(({ isReady }) => expect(isReady).toBe(true))
        expect(result.current).toMatchObject({
            role: 'admin',
            isMember: false,
            isAdmin: true,
            canManageOrg: true,
        })
    })

    test('useCurrentRole gives a member no right to manage', async () => {
        const { id, token } = await server.signIn({ role: 'member' })
        const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
        const memberDb = openDb({ url: server.url, auth }, id)
        onTestFinished(() => memberDb.close())
        const { result, until } = renderLiveHook(() => useCurrentRole(), { db: memberDb })
        await until(({ isReady }) => expect(isReady).toBe(true))
        expect(result.current).toMatchObject({
            role: 'member',
            isMember: true,
            isAdmin: false,
            canManageOrg: false,
        })
    })
})

describe('useUserPreference', () => {
    const renderView = (options?: Parameters<typeof useUserPreference>[3]) =>
        render(() => useUserPreference<string>('notes', 'view', 'list', options))

    test('writes nothing before the read ends, and two quick saves make one row', async () => {
        const { result, until } = renderView()
        const write = vi.spyOn(db.connection, 'write')
        expect(result.current[2].isReady).toBe(false)
        act(() => result.current[1]('too early'))
        await until(([, , { isReady }]) => expect(isReady).toBe(true))
        expect(result.current[0]).toBe('list')
        expect(write).not.toHaveBeenCalled()

        act(() => {
            result.current[1]('grid')
            result.current[1]('tiles')
        })
        await until(([view]) => expect(view).toBe('tiles'))
        await eventually(() => expect(write).toHaveBeenCalledTimes(2))
        await Promise.all(write.mock.results.map(({ value }) => value))
        expect(write.mock.calls.map(([ops]) => ops[0].op)).toEqual(['insert', 'update'])
        expect(notices).toEqual([])
    })

    test('a save that fails gives the old value back and calls onSaveError', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const onSaveError = vi.fn()
        const { result, until } = renderView({ onSaveError })
        await until(([, , { isReady }]) => expect(isReady).toBe(true))
        vi.spyOn(db.connection, 'write').mockRejectedValue(new Error('refused'))
        act(() => result.current[1]('grid'))
        await eventually(() => expect(onSaveError).toHaveBeenCalledTimes(1))
        expect(result.current[0]).toBe('list')
        expect(notices).toEqual([])
        expect(logged).toHaveBeenCalledTimes(1)
    })

    test('retry also recovers a collection that crashed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { result, until } = renderView()
        await until(([, , { isReady }]) => expect(isReady).toBe(true))
        const preferences = db.context.collection({
            package: 'core',
            collection: schema.user_preferences,
        })
        // No public call makes a crash: it is a broken rule of the store itself
        act(() => preferences._lifecycle.crash(new Error('broken')))
        await until(([, , { isError }]) => expect(isError).toBe(true))
        await act(() => result.current[2].retry())
        await until(([, , { isReady }]) => expect(isReady).toBe(true))
        expect(result.current[2].isError).toBe(false)
        act(() => result.current[1]('grid'))
        await until(([view]) => expect(view).toBe('grid'))
    })

    test('a read that fails writes nothing until retry', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const subscribe = vi.spyOn(db.connection, 'subscribe')
        subscribe.mockImplementationOnce((_collection, _query, { onError }) => {
            queueMicrotask(() => onError?.(new FerrobaseError('rule_denied', 'refused')))
            return () => {}
        })
        const { result, until } = renderView()
        await until(([, , { isError }]) => expect(isError).toBe(true))
        expect(result.current[2].isReady).toBe(false)
        const write = vi.spyOn(db.connection, 'write')
        act(() => result.current[1]('grid'))
        await act(() => result.current[2].retry())
        await until(([, , { isReady }]) => expect(isReady).toBe(true))
        expect(result.current[2].isError).toBe(false)
        expect(write).not.toHaveBeenCalled()
        act(() => result.current[1]('grid'))
        await eventually(() => expect(write).toHaveBeenCalledTimes(1))
        await act(async () => write.mock.results[0].value)
        expect(result.current[0]).toBe('grid')
    })
})
