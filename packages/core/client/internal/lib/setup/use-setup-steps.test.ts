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

const Step = () => null
const good = { id: 'plan', label: 'Plan', order: 'a0V', load: async () => ({ default: Step }) }

const giveStep = (name: string, step: unknown = good): Given => ({
    package: name,
    load: async () => ({ default: step }),
})

const lostFile = () => new TypeError('Failed to fetch dynamically imported module: /step.js')

let logged: ReturnType<typeof spyOnLog>
const spyOnLog = () => vi.spyOn(log, 'error').mockImplementation(() => {})

beforeEach(() => {
    logged = spyOnLog()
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
        const { result, untilReady } = openSteps()
        await untilReady()
        expect(result.current.steps).toMatchObject([{ id: 'shop:plan', label: 'Plan' }])
        expect(logged).toHaveBeenCalledOnce()
    })

    it('loads a file again that did not come', async () => {
        const load = vi.fn(good.load).mockRejectedValueOnce(lostFile())
        given.steps = [giveStep('shop', { ...good, load })]
        const { ids, untilReady } = openSteps()
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2), { timeout: 5_000 })
        await untilReady()
        expect(ids()).toEqual(['shop:plan'])
        expect(logged).not.toHaveBeenCalled()
    })

    it('goes on without a file that never comes, and stays ready while it tries again', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const load = vi.fn(good.load).mockReturnValueOnce(new Promise(() => {}))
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

it('a hidden app gives no step, and its step comes when the app shows again', async () => {
    const server = await startCoreServer()
    onTestFinished(() => server.stop())
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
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
