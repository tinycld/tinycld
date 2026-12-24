// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, renderHook } from '@testing-library/react'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import {
    SETUP_WAIT_MS,
    useIsSetupWaitOver,
    useShouldOpenSetup,
} from '@tinycld/core/client/internal/lib/setup/use-should-open-setup'
import { completeWizard, skipStep } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { START_WAIT_MS } from '@tinycld/core/client/internal/lib/start-wait'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

let fresh: TestServer
let seeded: TestServer

beforeAll(async () => {
    fresh = await startCoreServer('test-setup')
    seeded = await startCoreServer()
})
afterAll(async () => {
    await fresh?.stop()
    await seeded?.stop()
})
afterEach(() => {
    cleanup()
    useConnectionStateStore.setState({ state: 'hidden', hasConnected: false })
})

type Subscribe = Db['connection']['subscribe']
type Read = (read: () => () => void, ...args: Parameters<Subscribe>) => () => void

async function openApp(
    server: TestServer,
    role: 'owner' | 'admin' | 'member',
    /** Replaces the reads of these collections. `read` is the real one. */
    replaced: Record<string, Read> = {}
) {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const real = db.connection.subscribe.bind(db.connection)
    vi.spyOn(db.connection, 'subscribe').mockImplementation((...args) => {
        const replacement = replaced[args[0]]
        return replacement ? replacement(() => real(...args), ...args) : real(...args)
    })
    // A redirect goes out in the first render that says so, also when the next one takes it back
    const answers = new Set<boolean | undefined>()
    const view = renderLiveHook(
        () => {
            const shouldOpen = useShouldOpenSetup()
            answers.add(shouldOpen)
            return {
                shouldOpen,
                known: {
                    role: useCurrentRole().isReady,
                    row: useSetupWizardState().isReady,
                    branding: useOrgBranding().isReady,
                },
                update: useSetupWizardState().update,
            }
        },
        { db }
    )
    /** The answers of all renders, in their order, each one time. */
    return { ...view, answers: () => [...answers] }
}

const ALL_KNOWN = { role: true, row: true, branding: true }

/** A read that starts when the test releases it. */
function hold() {
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    const read: Read = start => {
        let end = () => {}
        let hasEnded = false
        void held.then(() => {
            if (!hasEnded) end = start()
        })
        return () => {
            hasEnded = true
            end()
        }
    }
    return { read, release }
}

const fails: Read = (_start, _address, _query, handlers) => {
    queueMicrotask(() => handlers.onError?.(new FerrobaseError('invalid_query', 'No')))
    return () => {}
}

test('a new server opens the steps for an owner, and never the app before them', async () => {
    const { until, answers } = await openApp(fresh, 'owner')
    await until(({ shouldOpen }) => expect(shouldOpen).toBe(true))
    expect(answers()).toEqual([undefined, true])
})

describe.each(['admin', 'member'] as const)('the start of the app of a user who is %s', role => {
    test('never opens the steps, in no render', async () => {
        const { until, answers } = await openApp(fresh, role)
        await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
        expect(answers()).toEqual([undefined, false])
    })

    test('does not wait for the row and the branding', async () => {
        const held = { 'core/settings': hold().read, 'core/org_branding': hold().read }
        const { until } = await openApp(fresh, role, held)
        await until(({ shouldOpen }) => expect(shouldOpen).toBe(false))
    })
})

test('a server with a name never opens the steps, in no render', async () => {
    const { until, answers } = await openApp(seeded, 'owner')
    await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    expect(answers()).toEqual([undefined, false])
})

describe.each([
    ['the role', 'role', 'users'],
    ['the row', 'row', 'core/settings'],
    ['the branding', 'branding', 'core/org_branding'],
] as const)('while %s is not known, no render opens the steps', (_, name, address) => {
    const others = { ...ALL_KNOWN, [name]: false }

    test('when its read takes long', async () => {
        const { read, release } = hold()
        const { until, answers } = await openApp(fresh, 'owner', { [address]: read })
        await until(({ known }) => expect(known).toEqual(others))
        expect(answers()).toEqual([undefined])
        await until(
            ({ shouldOpen }) => expect(shouldOpen).toBe(true),
            async () => release()
        )
        expect(answers()).toEqual([undefined, true])
    })

    test('when its read fails, and the app opens', async () => {
        const { until, answers } = await openApp(fresh, 'owner', { [address]: fails })
        await until(({ known, shouldOpen }) => {
            expect(known).toEqual(others)
            expect(shouldOpen).toBe(false)
        })
        expect(answers()).toEqual([undefined, false])
    })
})

describe('the wait for a read with no answer', () => {
    const renderWait = (isRoleKnown: boolean) => {
        vi.useFakeTimers()
        onTestFinished(() => void vi.useRealTimers())
        const facts = { isRoleKnown, isError: false }
        const { result } = renderHook(() => useIsSetupWaitOver(facts))
        return (ms: number) => {
            act(() => vi.advanceTimersByTime(ms))
            return result.current
        }
    }

    test('is short until the role came: the connection can stay shut', () => {
        // The notice of the connection shows before the limit, and the wait goes on
        useConnectionStateStore.setState({ state: 'reconnecting' })
        const isOverAfter = renderWait(false)
        expect(isOverAfter(START_WAIT_MS - 1)).toBe(false)
        expect(isOverAfter(1)).toBe(true)
    })

    test('is longer after that, and has an end', () => {
        const isOverAfter = renderWait(true)
        expect(isOverAfter(SETUP_WAIT_MS - 1)).toBe(false)
        expect(isOverAfter(1)).toBe(true)
    })
})

test('after a loss of the connection, the app opens normally', async () => {
    useConnectionStateStore.setState({ state: 'reconnecting', hasConnected: true })
    const { until, answers } = await openApp(fresh, 'owner')
    await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    expect(answers()).toEqual([false])
})

test('a first connection that is slow is no loss, and the steps still open', async () => {
    useConnectionStateStore.setState({ state: 'reconnecting', hasConnected: false })
    const { read, release } = hold()
    const { until, answers } = await openApp(fresh, 'owner', { users: read })
    await until(({ known }) => expect(known).toEqual({ ...ALL_KNOWN, role: false }))
    expect(answers()).toEqual([undefined])
    await until(
        ({ shouldOpen }) => expect(shouldOpen).toBe(true),
        async () => release()
    )
    expect(answers()).toEqual([undefined, true])
})

// The last one: it changes the server for good
test('steps that an owner left open again, until an owner ends them', async () => {
    const owner = await openApp(seeded, 'owner')
    await owner.until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    await act(() => owner.result.current.update(state => skipStep(state, 'core:apps')))
    const second = await openApp(seeded, 'owner')
    for (const { until } of [owner, second]) {
        await until(({ shouldOpen }) => expect(shouldOpen).toBe(true))
    }
    await act(() =>
        second.result.current.update(state => completeWizard(state, '2026-12-24T00:00:00.000Z'))
    )
    for (const { until } of [owner, second]) {
        await until(({ shouldOpen }) => expect(shouldOpen).toBe(false))
    }
})
