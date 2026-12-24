// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { onlineManager } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import {
    isSetupStepModule,
    STEP_LOAD_MS,
    useSetupSteps,
} from '@tinycld/core/client/internal/lib/setup/use-setup-steps'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { openDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { startCoreServer } from '@tinycld/core/server/internal/test-server'
import { memo } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

interface Given {
    package: string
    load: () => Promise<{ default: unknown }>
}

const given = vi.hoisted(() => ({ steps: [] as Given[] }))

vi.mock('ferrobase:packages', () => {
    const entry = (name: string) => ({
        name,
        version: '1.0.0',
        mount: `/${name}`,
        nav: { label: name, icon: 'box', order: 1 },
        settings: [],
        help: [],
    })
    return {
        packages: [entry('shop'), entry('stock')],
        slot: (name: string) => (name === 'core.setupSteps' ? given.steps : []),
    }
})

// The tests are about the steps of packages. The screens of core would come with them.
vi.mock('@tinycld/core/client/internal/lib/setup/registry', async importOriginal => ({
    ...(await importOriginal<object>()),
    setupStepEntries: [],
}))

const Step = () => null
const good = { id: 'plan', label: 'Plan', order: 'a0V', load: async () => ({ default: Step }) }

const giveStep = (name: string, step: unknown = good): Given => ({
    package: name,
    load: async () => ({ default: step }),
})

const lostFile = () => new TypeError('Failed to fetch dynamically imported module: /step.js')

const neverComes = () => new Promise<never>(() => {})

const spyOnLog = (level: 'error' | 'warn') => vi.spyOn(log, level).mockImplementation(() => {})
let logged: ReturnType<typeof spyOnLog>
let warned: ReturnType<typeof spyOnLog>

beforeEach(() => {
    logged = spyOnLog('error')
    warned = spyOnLog('warn')
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    given.steps = []
    // The app has one build, and each test here is another one
    publicQueryClient.clear()
})

/** The hook, with the ids of the steps in each render that was ready. */
function openSteps() {
    const ready: string[][] = []
    const view = renderHook(() => {
        const value = useSetupSteps()
        if (value.isReady) ready.push(value.steps.map(({ id }) => id))
        return value
    })
    const ids = () => view.result.current.steps.map(({ id }) => id)
    const untilReady = () => waitFor(() => expect(view.result.current.isReady).toBe(true))
    return { ...view, ids, ready, untilReady }
}

describe('isSetupStepModule', () => {
    it('accepts a function or memo component as default', () => {
        expect(isSetupStepModule({ default: Step })).toBe(true)
        expect(isSetupStepModule({ default: memo(Step) })).toBe(true)
    })

    it('rejects a module without a component, or with a hook that is not a function', () => {
        expect(isSetupStepModule(null)).toBe(false)
        expect(isSetupStepModule({})).toBe(false)
        expect(isSetupStepModule({ default: 'Step' })).toBe(false)
        expect(isSetupStepModule({ default: Step, useIsStepDone: true })).toBe(false)
    })
})

describe('useSetupSteps', () => {
    it('is ready with no step when no package gives one', () => {
        const { result } = openSteps()
        expect(result.current).toMatchObject({ steps: [], isReady: true, isError: false })
    })

    it('gives the steps by their keys, with the package in the id', async () => {
        const useIsStepDone = () => true
        given.steps = [
            giveStep('stock', { id: 'last', label: 'Last', load: good.load }),
            giveStep('stock', { ...good, id: 'later', order: 'a1' }),
            giveStep('shop', { ...good, load: async () => ({ default: Step, useIsStepDone }) }),
            giveStep('stock', { ...good, id: 'first', order: 'Zz' }),
        ]
        const { result, ids, untilReady } = openSteps()
        await untilReady()
        expect(ids()).toEqual(['stock:first', 'shop:plan', 'stock:later', 'stock:last'])
        const [first, plan] = result.current.steps
        expect(plan).toMatchObject({ package: 'shop', label: 'Plan', Component: Step })
        expect(plan.useIsStepDone).toBe(useIsStepDone)
        // With no hook of its own
        expect([first.useIsStepDone(), first.useIsStepVisible()]).toEqual([null, true])
        expect(logged).not.toHaveBeenCalled()
    })

    it('is not ready until the last package answered, and a late step goes to its own place', async () => {
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        given.steps = [
            { package: 'shop', load: () => held.then(() => ({ default: good })) },
            giveStep('stock', { ...good, id: 'later', order: 'a1' }),
        ]
        const { ids, ready, untilReady } = openSteps()
        await waitFor(() => expect(ids()).toEqual(['stock:later']))
        expect(ready).toEqual([])
        release()
        await untilReady()
        for (const shown of ready) expect(shown).toEqual(['shop:plan', 'stock:later'])
    })

    it.each<[string, Given]>([
        ['no value', { package: 'shop', load: async () => ({ default: undefined }) }],
        ['no id', giveStep('shop', { ...good, id: undefined })],
        ['an id that the address cannot hold', giveStep('shop', { ...good, id: 'a.b' })],
        ['no label', giveStep('shop', { ...good, label: ' ' })],
        ['a wrong order', giveStep('shop', { ...good, order: '10' })],
        ['no load', giveStep('shop', { ...good, load: undefined })],
        ['no component', giveStep('shop', { ...good, load: async () => ({}) })],
        [
            'an error in the step',
            giveStep('shop', { ...good, load: () => Promise.reject(new Error('broken')) }),
        ],
        ['an error', { package: 'shop', load: () => Promise.reject(new Error('broken')) }],
    ])('leaves out a step with %s, and logs it one time', async (_, wrong) => {
        given.steps = [wrong, giveStep('shop', { ...good, id: 'other' }), giveStep('stock')]
        for (let mount = 0; mount < 2; mount++) {
            const { result, ids, untilReady, unmount } = openSteps()
            await untilReady()
            expect(ids()).toEqual(['shop:other', 'stock:plan'])
            expect(result.current.isError).toBe(false)
            unmount()
        }
        expect(logged).toHaveBeenCalledOnce()
        expect(logged.mock.calls[0]).toEqual(['core.setup', expect.any(Error), { package: 'shop' }])
    })

    it('keeps the first of two steps with one id, and logs the other', async () => {
        given.steps = [giveStep('shop'), giveStep('shop', { ...good, label: 'Again' })]
        for (let mount = 0; mount < 2; mount++) {
            const { result, untilReady, unmount, rerender } = openSteps()
            await untilReady()
            rerender()
            expect(result.current.steps).toMatchObject([{ id: 'shop:plan', label: 'Plan' }])
            unmount()
        }
        expect(logged).toHaveBeenCalledOnce()
        expect(logged.mock.calls[0]).toEqual(['core.setup', expect.any(Error), { package: 'shop' }])
    })

    it('loads a file again that did not come', async () => {
        const load = vi.fn(good.load).mockRejectedValueOnce(lostFile())
        given.steps = [giveStep('shop', { ...good, load })]
        const { ids, untilReady } = openSteps()
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2), { timeout: 5_000 })
        await untilReady()
        expect(ids()).toEqual(['shop:plan'])
        expect(logged).not.toHaveBeenCalled()
        expect(warned).not.toHaveBeenCalled()
    })

    it.each([
        ['is lost', () => Promise.reject(lostFile())],
        ['never comes', neverComes],
    ])('a file that %s stops only its own step, with one line in the log', async (_, load) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        given.steps = [
            giveStep('shop', { ...good, load }),
            giveStep('shop', { ...good, id: 'other' }),
            giveStep('shop', { ...good, id: 'wrong', load: async () => ({}) }),
        ]
        const { result, ids } = openSteps()
        await act(() => vi.advanceTimersByTimeAsync(STEP_LOAD_MS + 1))
        expect(result.current).toMatchObject({ isReady: true, isError: true })
        expect(ids()).toEqual(['shop:other'])
        // The user tries again, with the same end
        await act(async () => {
            void result.current.retry()
            await vi.advanceTimersByTimeAsync(STEP_LOAD_MS + 1)
        })
        expect(result.current).toMatchObject({ isReady: true, isError: true })
        expect(warned.mock.calls).toEqual([['core.setup', expect.any(String), { package: 'shop' }]])
        // The wrong step
        expect(logged).toHaveBeenCalledOnce()
    })

    it('has one limit for all tries of a file', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const load = vi
            .fn(good.load)
            .mockRejectedValueOnce(lostFile())
            .mockImplementation(neverComes)
        given.steps = [giveStep('shop', { ...good, load })]
        const { result } = openSteps()
        await act(() => vi.advanceTimersByTimeAsync(STEP_LOAD_MS - 1))
        expect(load).toHaveBeenCalledTimes(2)
        expect(result.current.isReady).toBe(false)
        await act(() => vi.advanceTimersByTimeAsync(2))
        expect(result.current).toMatchObject({ isReady: true, isError: true })
    })

    it('goes on without a file that never comes, and stays ready while it tries again', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const load = vi.fn(good.load).mockImplementationOnce(neverComes)
        given.steps = [giveStep('shop', { ...good, load }), giveStep('stock')]
        const { result, ids, ready } = openSteps()
        await act(() => vi.advanceTimersByTimeAsync(STEP_LOAD_MS - 1))
        expect(result.current.isReady).toBe(false)
        // The limit, and then the timer with which React Query tells its hooks
        await act(() => vi.advanceTimersByTimeAsync(2))
        expect(result.current).toMatchObject({ isReady: true, isError: true })
        expect(ids()).toEqual(['stock:plan'])

        const before = ready.length
        let hasLeft = false
        const { unmount } = renderHook(() => {
            const { isReady } = useSetupSteps()
            hasLeft ||= !isReady
        })
        await act(async () => {
            void result.current.retry()
            await vi.advanceTimersByTimeAsync(2)
        })
        expect(result.current).toMatchObject({ isReady: true, isError: false })
        expect(ids()).toEqual(['shop:plan', 'stock:plan'])
        expect(ready.length).toBeGreaterThan(before)
        expect(hasLeft).toBe(false)
        unmount()
    })

    it('loads the steps also when the browser says that it is offline', async () => {
        onlineManager.setOnline(false)
        onTestFinished(() => onlineManager.setOnline(true))
        given.steps = [giveStep('shop')]
        const { ids, untilReady } = openSteps()
        await untilReady()
        expect(ids()).toEqual(['shop:plan'])
    })
})

/** The data of an owner, on a server of its own. */
async function openOwner() {
    const server = await startCoreServer()
    onTestFinished(() => server.stop())
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    return db
}

/** The data of an owner who hid `shop`, and what shows it again. */
async function openWithoutShop() {
    const db = await openOwner()
    const { result, until } = renderLiveHook(useHiddenApps, { db })
    await until(({ isReady }) => expect(isReady).toBe(true))
    act(() => result.current.setHidden('shop', true))
    await until(({ hidden }) => expect(hidden.has('shop')).toBe(true))
    return { db, showShop: () => act(() => result.current.setHidden('shop', false)) }
}

it('a hidden app loads nothing, so its lost file delays nothing and gives no error', async () => {
    const { db } = await openWithoutShop()
    const load = vi.fn(neverComes)
    given.steps = [{ package: 'shop', load }, giveStep('stock')]
    const { result, until } = renderLiveHook(useSetupSteps, { db })
    await until(({ isReady }) => expect(isReady).toBe(true))
    expect(result.current).toMatchObject({ steps: [{ id: 'stock:plan' }], isError: false })
    expect(load).not.toHaveBeenCalled()
})

it('an app that shows later does not close the open step', async () => {
    const { db, showShop } = await openWithoutShop()
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    // `memo` gives a plain object, and a copy of it would be another component
    const steps = ['one', 'two'].map(id => ({ id, Component: memo(() => null) }))
    const load = vi.fn(() => held.then(() => ({ default: { ...good, order: 'Zz' } })))
    given.steps = [
        { package: 'shop', load },
        ...steps.map(({ id, Component }) =>
            giveStep('stock', { ...good, id, load: async () => ({ default: Component }) })
        ),
    ]
    const renders: ReturnType<typeof useSetupSteps>[] = []
    const { until } = renderLiveHook(
        () => {
            const setup = useSetupSteps()
            renders.push(setup)
            return setup
        },
        { db }
    )
    await until(({ isReady }) => expect(isReady).toBe(true))
    const firstReady = renders.findIndex(({ isReady }) => isReady)
    showShop()
    await waitFor(() => expect(load).toHaveBeenCalled())
    release()
    await until(({ steps }) =>
        expect(steps.map(({ id }) => id)).toEqual(['shop:plan', 'stock:one', 'stock:two'])
    )
    for (const { isReady, steps: shown } of renders.slice(firstReady)) {
        expect(isReady).toBe(true)
        for (const { id, Component } of steps) {
            expect(shown.find(step => step.id === `stock:${id}`)?.Component).toBe(Component)
        }
    }
})

it('a hidden app gives no step, and its step comes when the app shows again', async () => {
    const db = await openOwner()
    given.steps = [giveStep('shop'), giveStep('stock')]
    const readyWith: number[] = []
    const { result, until } = renderLiveHook(
        () => {
            const setup = useSetupSteps()
            if (setup.isReady) readyWith.push(setup.steps.length)
            return {
                ids: setup.steps.map(step => step.id),
                isReady: setup.isReady,
                apps: useHiddenApps(),
            }
        },
        { db }
    )
    await until(({ isReady }) => expect(isReady).toBe(true))
    // No render was ready before the app knew which apps are hidden
    expect(new Set(readyWith)).toEqual(new Set([2]))
    act(() => result.current.apps.setHidden('shop', true))
    await until(({ ids }) => expect(ids).toEqual(['stock:plan']))
    act(() => result.current.apps.setHidden('shop', false))
    await until(({ ids }) => expect(ids).toEqual(['shop:plan', 'stock:plan']))
})
