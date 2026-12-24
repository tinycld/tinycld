// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import { useShouldOpenSetup } from '@tinycld/core/client/internal/lib/setup/use-should-open-setup'
import { completeWizard, skipStep } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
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
    useConnectionStateStore.setState({ state: 'hidden' })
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
    let hasOpened = false
    const view = renderLiveHook(
        () => {
            const shouldOpen = useShouldOpenSetup()
            hasOpened ||= shouldOpen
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
    return { ...view, hasOpened: () => hasOpened }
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

test.each(['owner', 'admin'] as const)('a new server opens the steps for an %s', async role => {
    const { until } = await openApp(fresh, role)
    await until(({ shouldOpen }) => expect(shouldOpen).toBe(true))
})

test('a member never gets the steps, in no render', async () => {
    const { until, hasOpened } = await openApp(fresh, 'member')
    await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    expect(hasOpened()).toBe(false)
})

test('a server with a name never opens the steps, in no render', async () => {
    const { until, hasOpened } = await openApp(seeded, 'owner')
    await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    expect(hasOpened()).toBe(false)
})

describe.each([
    ['the role', 'role', 'users'],
    ['the row', 'row', 'core/settings'],
    ['the branding', 'branding', 'core/org_branding'],
] as const)('while %s is not known, no render opens the steps', (_, name, address) => {
    const others = { ...ALL_KNOWN, [name]: false }

    test('when its read takes long', async () => {
        const { read, release } = hold()
        const { until, hasOpened } = await openApp(fresh, 'owner', { [address]: read })
        await until(({ known }) => expect(known).toEqual(others))
        expect(hasOpened()).toBe(false)
        await until(
            ({ shouldOpen }) => expect(shouldOpen).toBe(true),
            async () => release()
        )
    })

    test('when its read fails', async () => {
        const { until, hasOpened } = await openApp(fresh, 'owner', { [address]: fails })
        await until(({ known }) => expect(known).toEqual(others))
        expect(hasOpened()).toBe(false)
    })
})

test('while the connection has a problem, the app opens normally', async () => {
    useConnectionStateStore.setState({ state: 'reconnecting' })
    const { until, hasOpened } = await openApp(fresh, 'owner')
    await until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    expect(hasOpened()).toBe(false)
})

// The last one: it changes the server for good
test('steps that an owner left open again also for an admin, until the end', async () => {
    const owner = await openApp(seeded, 'owner')
    await owner.until(({ known }) => expect(known).toEqual(ALL_KNOWN))
    await act(() => owner.result.current.update(state => skipStep(state, 'core:apps')))
    const admin = await openApp(seeded, 'admin')
    for (const { until } of [owner, admin]) {
        await until(({ shouldOpen }) => expect(shouldOpen).toBe(true))
    }
    await act(() =>
        admin.result.current.update(state => completeWizard(state, '2026-12-24T00:00:00.000Z'))
    )
    for (const { until } of [owner, admin]) {
        await until(({ shouldOpen }) => expect(shouldOpen).toBe(false))
    }
})
