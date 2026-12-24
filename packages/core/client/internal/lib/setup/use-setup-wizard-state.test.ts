// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import {
    completeWizard,
    continueStep,
    skipStep,
} from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import schema from '@tinycld/core/schema'
import {
    insert as insertRow,
    rows,
    update as updateRow,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { WizardState } from '@tinycld/core/shared/internal/lib/setup-wizard'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

let server: TestServer
let notices: ErrorNotice[]
let stopNotices: () => void

// A server for each test: no client deletes the row
beforeEach(async () => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
    server = await startCoreServer('test-setup')
})
afterEach(async () => {
    cleanup()
    stopNotices()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await server.stop()
})

type Role = 'owner' | 'admin' | 'member'

async function openData(role: Role = 'owner') {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    return db
}

/** One tab: the hook with a connection of its own, after the read. */
async function openTab(role?: Role) {
    const db = await openData(role)
    const write = vi.spyOn(db.connection, 'write')
    const view = renderLiveHook(
        () => ({
            ...useSetupWizardState(),
            settings: usePackage('core').collection(schema.settings),
        }),
        { db }
    )
    expect(view.result.current).toMatchObject({ state: null, hasRow: false, isReady: false })
    await view.until(({ isReady }) => expect(isReady).toBe(true))
    const skip = (step: string) => view.result.current.update(state => skipStep(state, step))
    const finish = (at: string) => view.result.current.update(state => completeWizard(state, at))
    /** The operations that went to the server, such as `insert`. */
    const operations = () => write.mock.calls.map(([ops]) => ops.map(({ op }) => op).join())
    const update = (change: (state: WizardState) => WizardState) =>
        view.result.current.update(change)
    return { ...view, db, write, update, skip, finish, operations }
}

test('the first action makes the row, and the next one changes it', async () => {
    const { result, skip, finish, operations } = await openTab()
    expect(result.current).toMatchObject({ state: null, hasRow: false })
    await act(() => skip('core:apps'))
    expect(result.current).toMatchObject({ hasRow: true, state: { skipped: ['core:apps'] } })
    const startedAt = result.current.state?.startedAt ?? ''
    expect(new Date(startedAt).toISOString()).toBe(startedAt)
    await act(() => finish('2026-12-24T00:00:00.000Z'))
    expect(result.current.state).toEqual({
        startedAt,
        acknowledged: [],
        skipped: ['core:apps'],
        completedAt: '2026-12-24T00:00:00.000Z',
    })
    expect(operations()).toEqual(['insert', 'update'])
})

test('a start makes the row one time, and changes no row that is there', async () => {
    const [first, second] = [await openTab(), await openTab('admin')]
    // The second one of two at the same time gets a conflict, which is no failure
    await act(() => Promise.all([first.result.current.start(), second.result.current.start()]))
    for (const { until } of [first, second]) {
        await until(({ state }) => expect(state).toMatchObject({ acknowledged: [], skipped: [] }))
    }
    await act(() => first.skip('core:apps'))
    await act(() => first.result.current.start())
    expect(first.result.current.state?.skipped).toEqual(['core:apps'])
    expect([...first.operations(), ...second.operations()].toSorted()).toEqual([
        'insert',
        'insert',
        'update',
    ])
    expect(notices).toEqual([])
})

test('two actions with no wait between them keep both changes', async () => {
    const { result, skip, operations } = await openTab()
    await act(() => Promise.all([skip('core:apps'), skip('core:team')]))
    expect(result.current.state?.skipped).toEqual(['core:apps', 'core:team'])
    expect(operations()).toEqual(['insert', 'update'])
})

test('of two first actions in two tabs, the second one becomes an update', async () => {
    const [first, second] = [await openTab(), await openTab('admin')]
    await act(() => Promise.all([first.skip('core:apps'), second.skip('core:team')]))
    for (const { until } of [first, second]) {
        await until(({ state }) =>
            expect(state?.skipped.toSorted()).toEqual(['core:apps', 'core:team'])
        )
    }
    expect([...first.operations(), ...second.operations()].toSorted()).toEqual([
        'insert',
        'insert',
        'update',
    ])
    expect(notices).toEqual([])
})

test('the first action works when the row of another tab did not arrive', async () => {
    let isLost = false
    class LossySocket extends WebSocket {
        constructor(url: string) {
            super(url)
            // The first listener, so it runs before the one of the connection
            this.addEventListener('message', event => {
                const { t } = JSON.parse(String(event.data))
                if (t === 'writeResult') isLost = false
                if (isLost && (t === 'change' || t === 'commit')) event.stopImmediatePropagation()
            })
        }
    }
    const other = await openTab()
    vi.stubGlobal('WebSocket', LossySocket)
    const behind = await openTab()
    isLost = true
    await act(() => other.finish('2026-12-24T00:00:00.000Z'))
    await act(() => behind.skip('core:team'))
    expect(behind.operations()).toEqual(['insert', 'update'])
    for (const { until } of [other, behind]) {
        // The end of the other tab stays
        await until(({ state }) =>
            expect(state).toMatchObject({
                skipped: ['core:team'],
                completedAt: '2026-12-24T00:00:00.000Z',
            })
        )
    }
    expect(notices).toEqual([])
})

const END = '2026-12-24T00:00:00.000Z'

/** Two tabs that both have the row. */
async function openTwoTabs() {
    const [first, second] = [await openTab(), await openTab('admin')]
    await act(() => first.update(state => state))
    for (const { until } of [first, second]) {
        await until(({ hasRow }) => expect(hasRow).toBe(true))
    }
    return [first, second]
}

const acknowledge = (id: string) => (state: WizardState) =>
    continueStep(state, { id, label: id, isVisible: true, isDone: null })

test.each([
    ['the end first', 0],
    ['the other action first', 1],
])('two tabs write at the same time, %s, and the end stays', async (_, place) => {
    const [first, second] = await openTwoTabs()
    const writes = [() => second.skip('core:team')]
    writes.splice(place, 0, () => first.finish(END))
    await act(() => Promise.all(writes.map(write => write())))
    // One more write of each tab: nothing of the race is still on its way after it
    await act(() => first.update(acknowledge('core:apps')))
    await act(() => second.update(acknowledge('core:email')))
    for (const { until } of [first, second]) {
        await until(({ state }) =>
            expect(state).toMatchObject({
                acknowledged: ['core:apps', 'core:email'],
                completedAt: END,
            })
        )
    }
    expect(notices).toEqual([])
})

test('two tabs that continue at the same time keep both steps', async () => {
    const [first, second] = await openTwoTabs()
    await act(() =>
        Promise.all([
            first.update(acknowledge('core:apps')),
            second.update(acknowledge('core:email')),
        ])
    )
    for (const { until } of [first, second]) {
        await until(({ state }) =>
            expect(state?.acknowledged.toSorted()).toEqual(['core:apps', 'core:email'])
        )
    }
})

test('no write takes the end away, and a row of another name stays as it was sent', async () => {
    const { result, db, finish, until } = await openTab()
    await act(() => finish(END))
    const id = result.current.settings.toArray[0].id
    const client = { id: newId(), connection: db.connection }
    const set = (row: string, value: Record<string, number | string | string[]>) =>
        updateRow(client, 'core/settings', row, { value })
    const open = { startedAt: 'x', acknowledged: [], skipped: ['core:team'] }
    await act(() => set(id, open))
    await until(({ state }) => expect(state).toEqual({ ...open, completedAt: END }))
    // Without the hook, the rows have no end after these two
    await act(() => set(id, { steps: 3 }))
    await act(() => set(id, open))
    await until(({ state }) => expect(state).toEqual({ ...open, completedAt: END }))

    const other = { id: newId(), app: 'widgets', name: 'setup.wizard' }
    await insertRow(client, 'core/settings', { ...other, value: { ...open, completedAt: END } })
    await set(other.id, open)
    const stored = (await rows(client, 'core/settings')).find(row => row.id === other.id)
    expect(stored?.value).toEqual(open)
})

test('an action before the read ended is refused, and nothing goes out', async () => {
    const db = await openData()
    const write = vi.spyOn(db.connection, 'write')
    // No answer comes
    vi.spyOn(db.connection, 'subscribe').mockImplementation(() => () => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderLiveHook(useSetupWizardState, { db })
    await act(() => expect(result.current.update(state => state)).rejects.toThrow('not loaded yet'))
    expect(write).not.toHaveBeenCalled()
    expect(notices).toMatchObject([{ body: 'The setup is not loaded yet. Try again.' }])
})

test('a read that failed gives an error, and works after a retry', async () => {
    const owner = await openTab()
    await act(() => owner.skip('core:apps'))
    const db = await openData()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(db.connection, 'subscribe').mockImplementationOnce((_address, _query, handlers) => {
        queueMicrotask(() => handlers.onError?.(new FerrobaseError('invalid_query', 'No')))
        return () => {}
    })
    const { result, until } = renderLiveHook(useSetupWizardState, { db })
    await until(({ isError }) => expect(isError).toBe(true))
    expect(result.current).toMatchObject({ isReady: false, state: null, hasRow: false })
    await until(
        ({ isReady, state }) => {
            expect(isReady).toBe(true)
            expect(state?.skipped).toEqual(['core:apps'])
        },
        () => result.current.retry()
    )
    expect(result.current.isError).toBe(false)
})

test('another failure of the first action goes to the user, with no update after it', async () => {
    const other = await openTab()
    const { until, skip, write, operations } = await openTab()
    // The row of another tab is there at the refusal, so an update would succeed
    write.mockImplementationOnce(async () => {
        await other.skip('core:team')
        throw new FerrobaseError('server_error', 'No')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(() => expect(skip('core:apps')).rejects.toMatchObject({ code: 'server_error' }))
    await until(({ state }) => expect(state?.skipped).toEqual(['core:team']))
    expect(operations()).toEqual(['insert'])
    expect(notices).toHaveLength(1)
})

test('the rules refuse the action of a member, who still reads the row', async () => {
    const member = await openTab('member')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await act(() => expect(member.skip('core:apps')).rejects.toMatchObject({ code: 'rule_denied' }))
    expect(member.operations()).toEqual(['insert'])
    expect(notices).toHaveLength(1)
    const owner = await openTab()
    await act(() => owner.skip('core:apps'))
    await member.until(({ hasRow }) => expect(hasRow).toBe(true))
})

test('a value that cannot be read has a row and no state, and an action starts again', async () => {
    const { result, skip, until, operations } = await openTab()
    await act(async () => {
        const row = { id: newId(), app: 'core', name: 'setup.wizard', value: { steps: 3 } }
        await result.current.settings.insert(row).when('settled')
    })
    await until(({ hasRow }) => expect(hasRow).toBe(true))
    expect(result.current.state).toBeNull()
    await act(() => skip('core:apps'))
    expect(result.current.state?.skipped).toEqual(['core:apps'])
    expect(operations()).toEqual(['insert', 'update'])
})

test('it asks only for its own row', async () => {
    const db = await openData()
    const subscribe = vi.spyOn(db.connection, 'subscribe')
    const { until } = renderLiveHook(useSetupWizardState, { db })
    await until(({ isReady }) => expect(isReady).toBe(true))
    const queries = subscribe.mock.calls.filter(([address]) => address === 'core/settings')
    expect(queries).toHaveLength(1)
    expect(JSON.stringify(queries[0][1])).toContain('setup.wizard')
})
