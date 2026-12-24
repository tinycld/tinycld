// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup, renderHook } from '@testing-library/react'
import { emptyDraft, type RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import { useLastRuns } from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { rows } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

let server: TestServer
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

async function openAs(role: string): Promise<Db> {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    return openDb({ url: server.url, auth }, id)
}

beforeEach(async () => {
    db = await openAs('admin')
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    db.close()
    stopNotices()
    vi.restoreAllMocks()
})

const draftWith = (name: string, given: Partial<RuleDraft> = {}): RuleDraft => ({
    ...emptyDraft('personal'),
    name,
    trigger: 'core:manual',
    actions: [{ uid: newId(), ref: 'core:notify', params: { title: 'Hello' } }],
    ...given,
})

/** My personal rules on the server, in their order. */
async function savedRules() {
    const all = await rows({ id: db.userId, connection: db.connection }, 'core/rules')
    return all
        .filter(({ scope }) => scope === 'personal')
        .sort((a, b) => Number(a.position) - Number(b.position))
}
const savedNames = async () => (await savedRules()).map(({ name }) => name)

const render = () => renderLiveHook(() => ({ ...useRuleMutations(), runs: useLastRuns() }), { db })

/** The record of a builder that opened for a new rule. */
const newRecord = () => renderHook(() => useNewRecordId()).result

const asNew = (draft: RuleDraft) => ({ target: newRecord().current, draft })

async function renderWith(...names: string[]) {
    const view = render()
    for (const name of names) {
        // Not inside `act`, which holds the first render of the record until its end
        const sent = asNew(draftWith(name))
        await act(() => view.result.current.save.mutateAsync(sent))
    }
    return view
}

/** Keeps the changes of the server from the rows of the page until `release`, as on a slow connection. */
function holdChanges() {
    const held: (() => void)[] = []
    let isHolding = true
    const later =
        <A extends unknown[]>(run: (...args: A) => void) =>
        (...args: A) => {
            if (isHolding) held.push(() => run(...args))
            else run(...args)
        }
    const { subscribe } = db.connection
    vi.spyOn(db.connection, 'subscribe').mockImplementation((collection, query, handlers) =>
        subscribe(collection, query, {
            ...handlers,
            onDelta: later(handlers.onDelta),
            onInsert: later(handlers.onInsert),
            onUpdate: later(handlers.onUpdate),
        })
    )
    return () => {
        isHolding = false
        for (const run of held) run()
    }
}

const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

describe('save', () => {
    test('a new rule is on, belongs to the user and comes last of its scope', async () => {
        const { result } = await renderWith('One', 'Two')
        const sent = asNew(draftWith('Org', { scope: 'org' }))
        await act(() => result.current.save.mutateAsync(sent))
        expect(await savedRules()).toMatchObject([
            { name: 'One', position: 0, enabled: true, owner: db.userId },
            { name: 'Two', position: 1 },
        ])
        const all = await rows({ id: db.userId, connection: db.connection }, 'core/rules')
        expect(all.find(({ name }) => name === 'Org')).toMatchObject({ scope: 'org' })
    })

    test('a change keeps the place of the rule and does not turn it on', async () => {
        const { result } = await renderWith('One', 'Two')
        const [one] = await savedRules()
        const id = String(one?.id)
        await act(() => result.current.setEnabled.mutateAsync({ id, enabled: false }))
        await act(() =>
            result.current.save.mutateAsync({ target: id, draft: draftWith('Changed') })
        )
        const [changed] = await savedRules()
        expect(changed).toMatchObject({ id, name: 'Changed', enabled: false, position: 0 })
    })

    test('a refusal goes to the form with the draft of the save, and to nobody else', async () => {
        const onSaveError = vi.fn()
        const { result } = renderLiveHook(() => useRuleMutations({ onSaveError }), { db })
        const action = { uid: 'a', ref: 'core:post-webhook', params: { url: 'no address' } }
        const sent = asNew(draftWith('Hook', { actions: [action] }))
        await act(() => result.current.save.mutateAsync(sent).catch(() => {}))
        const [error, given] = onSaveError.mock.calls[0] ?? []
        expect(error).toMatchObject({ code: 'rejected', field: 'actions.0.params.url' })
        expect(given).toBe(sent)
        expect(notices).toEqual([])
        expect(await savedNames()).toEqual([])
    })
})

describe('a second save of a new rule after a lost answer', () => {
    const uid = newId()
    const hook = (name: string, secret: string) =>
        draftWith(name, {
            actions: [
                { uid, ref: 'core:post-webhook', params: { url: 'https://example.com', secret } },
            ],
        })

    // The slow connection: the second save starts before the page has the row of the first one
    test.each([
        { isSlow: false, isStored: true },
        { isSlow: true, isStored: true },
        { isSlow: false, isStored: false },
    ])('gives one rule with the newest text: %o', async ({ isSlow, isStored }) => {
        const release = isSlow ? holdChanges() : () => {}
        const { result, until } = render()
        const record = newRecord()
        const { id } = record.current
        const save = (draft: RuleDraft) =>
            result.current.save.mutateAsync({ target: record.current, draft })
        const { write } = db.connection
        const writes = vi.spyOn(db.connection, 'write')
        writes.mockImplementationOnce(async (...args) => {
            if (isStored) await write(...args)
            throw NO_ANSWER
        })
        await act(() => expect(save(hook('First', 'one'))).rejects.toBe(NO_ANSWER))
        expect(notices).toMatchObject([{ body: UNKNOWN_OUTCOME_MESSAGE }])
        expect(await savedNames()).toEqual(isStored ? ['First'] : [])

        const second = save(hook('Newest', 'two'))
        if (isSlow) {
            // The save loads the rule itself, so its change goes out before the first row comes
            await vi.waitFor(() => expect(writes).toHaveBeenCalledTimes(2))
            release()
        }
        await act(() => second)
        expect(await savedRules()).toMatchObject([
            { id, name: 'Newest', enabled: true, position: 0, owner: db.userId },
        ])
        // The server puts the secret of the last write in place of the one before
        expect(JSON.stringify(writes.mock.calls.at(-1))).toContain('"secret":"two"')
        await until(({ save: { isPending } }) => expect(isPending).toBe(false))
    })
})

test('a save of a rule that is not on this device tells a gone one from one that did not load', async () => {
    const { result } = render()
    const target = newId()
    const draft = draftWith('Lost')
    const save = (isGone: boolean) =>
        act(() => result.current.save.mutateAsync({ target, isGone, draft }).catch(() => {}))
    await save(true)
    expect(notices.at(-1)).toMatchObject({ body: 'This rule does not exist any more.' })
    await save(false)
    expect(notices.at(-1)).toMatchObject({ body: 'This rule did not load. Try again.' })
})

test('each run that starts has its notice, also two at the same time', async () => {
    const { result } = await renderWith('First', 'Second')
    const [first, second] = (await savedRules()).map(({ id }) => String(id))
    useToastStore.setState({ toasts: [] })
    const { mutateAsync } = result.current.runNow
    await act(() =>
        Promise.all([
            mutateAsync({ id: String(first), name: 'First' }),
            mutateAsync({ id: String(second), name: 'Second' }),
        ])
    )
    const titles = useToastStore.getState().toasts.map(({ title }) => title)
    expect(titles.sort()).toEqual(['“First” started', '“Second” started'])
})

test('a run with no answer sends the user to the run history', async () => {
    const { result } = await renderWith('Slow')
    const [rule] = await savedRules()
    vi.spyOn(db.connection, 'call').mockRejectedValueOnce(NO_ANSWER)
    const run = { id: String(rule?.id), name: 'Slow' }
    await act(() => result.current.runNow.mutateAsync(run).catch(() => {}))
    expect(notices).toMatchObject([
        {
            body: 'The server did not answer. The run may have started: look in the run history before you try again.',
        },
    ])
})

describe('reorder', () => {
    test('writes only the rules that moved, in one request', async () => {
        const { result } = await renderWith('A', 'B', 'C')
        const [a, b, c] = (await savedRules()).map(({ id }) => String(id))
        const write = vi.spyOn(db.connection, 'write')
        await act(() => result.current.reorder.mutateAsync([a, c, b].map(String)))
        expect(await savedNames()).toEqual(['A', 'C', 'B'])
        expect(write).toHaveBeenCalledTimes(1)
        expect(write.mock.calls[0]?.[0]).toHaveLength(2)
        await act(() => result.current.reorder.mutateAsync([a, c, b].map(String)))
        expect(write).toHaveBeenCalledTimes(1)
    })

    test('a refused order takes the rows back and rejects, so that the list drops it', async () => {
        const { result } = await renderWith('A', 'B')
        const ids = (await savedRules()).map(({ id }) => String(id)).reverse()
        vi.spyOn(db.connection, 'write').mockRejectedValueOnce(
            new FerrobaseError('rule_denied', 'update rule of core/rules')
        )
        await act(() =>
            expect(result.current.reorder.mutateAsync(ids)).rejects.toMatchObject({
                code: 'rule_denied',
            })
        )
        expect(notices).toMatchObject([{ body: 'You cannot change this rule.' }])
        expect(await savedNames()).toEqual(['A', 'B'])
    })
})

test('a delete of a rule that is gone is done', async () => {
    const { result } = await renderWith('A')
    const [rule] = await savedRules()
    vi.spyOn(db.connection, 'write').mockRejectedValueOnce(new FerrobaseError('not_found', 'x'))
    await act(() => result.current.remove.mutateAsync(String(rule?.id)))
    expect(notices).toEqual([])
})

test('a rule runs now, and its last run shows', async () => {
    const { result, until } = await renderWith('Runs', 'Waits')
    const [runs, waits] = (await savedRules()).map(({ id }) => String(id))
    await until(({ runs: { isReady } }) => expect(isReady).toBe(true))
    expect(result.current.runs.lastRuns.size).toBe(0)
    await act(() => result.current.runNow.mutateAsync({ id: String(runs), name: 'Runs' }))
    await until(({ runs: { lastRuns } }) =>
        expect(lastRuns.get(String(runs))).toMatchObject({ state: 'matched' })
    )
    expect(result.current.runs.lastRuns.has(String(waits))).toBe(false)
    expect(result.current.runs.isError).toBe(false)
})

test('a refusal of a run is a notice with the words of the server', async () => {
    const { result } = await renderWith('A')
    const gone = { id: newId(), name: 'Gone' }
    await act(() => result.current.runNow.mutateAsync(gone).catch(() => {}))
    expect(notices).toMatchObject([{ body: 'This rule does not exist.' }])
})
