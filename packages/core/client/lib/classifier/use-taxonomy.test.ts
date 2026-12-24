// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId, type Row } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import type { TaxonomyRowValues } from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import { type TaxonomyScope, useTaxonomy } from '@tinycld/core/client/lib/classifier/use-taxonomy'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import {
    insert,
    type Role,
    remove,
    rows,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const TAXONOMY = 'core/classifier_labels'
const LABELS = 'core/labels'

let server: TestServer
let opened: Db[] = []
let notices: ErrorNotice[] = []
let stopNotices = () => {}
/** The labels of the organization stay from test to test, so each test has names and an app of its own. */
let app: string

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

beforeEach(() => {
    app = `app-${newId()}`
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    cleanup()
    for (const db of opened) db.close()
    opened = []
    stopNotices()
    vi.restoreAllMocks()
})

async function openAs(role: Role): Promise<Db> {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    opened.push(db)
    return db
}

const clientOf = (db: Db) => ({ id: db.userId, connection: db.connection })

/** The rows of the test on the server, past the store of the hook. */
const storedOf = async (db: Db) =>
    (await rows(clientOf(db), TAXONOMY))
        .filter(row => row.app === app)
        .sort((a, b) => Number(a.position) - Number(b.position))

const labelsNamed = async (db: Db, name: string) =>
    (await rows(clientOf(db), LABELS)).filter(
        label => String(label.name).toLowerCase() === name.toLowerCase()
    )

const makeRow = (name: string, values: Partial<TaxonomyRowValues> = {}): TaxonomyRowValues => ({
    id: newId(),
    name,
    assignWhen: `It is ${name}`,
    autoAction: false,
    ...values,
})

async function open(role: Role, scope: TaxonomyScope, prepare?: (db: Db) => Promise<unknown>) {
    const db = await openAs(role)
    await prepare?.(db)
    const setError = vi.fn()
    let values: TaxonomyRowValues[] = []
    const form = { setError, getValues: () => ({ rows: values }) }
    const view = renderLiveHook(() => useTaxonomy(app, scope, form), { db })
    await view.until(({ isReady }) => expect(isReady).toBe(true))
    /** Saves the rows, and gives the refusal or null. `loaded` has the rows that the form started from. */
    async function save(next: TaxonomyRowValues[], loaded: TaxonomyRowValues[] = []) {
        values = next
        const { mutateAsync } = view.result.current.save
        return act(() =>
            mutateAsync({ rows: next, loaded }).then(
                () => null,
                (error: unknown) => error
            )
        )
    }
    /** A first save, which gives rows for the next one. */
    async function start(...names: string[]) {
        const made = names.map(name => makeRow(name))
        expect(await save(made)).toBeNull()
        return made
    }
    /** The rows that the form has now, when the user changes them during a save. */
    const showRows = (now: TaxonomyRowValues[]) => {
        values = now
    }
    return { db, setError, save, start, showRows, ...view }
}

test('a save makes each row and its label with one request', async () => {
    const { db, save, until } = await open('member', 'personal')
    const write = vi.spyOn(db.connection, 'write')
    const given = [makeRow('Reply'), makeRow('Junk', { autoAction: true })]
    await save(given)
    expect(write).toHaveBeenCalledTimes(1)
    await until(({ rows }) =>
        expect(rows).toEqual(given.map(row => expect.objectContaining({ ...row })))
    )
    const [reply, junk] = await storedOf(db)
    const of = { user: db.userId, scope: db.userId }
    expect(reply).toMatchObject({ ...of, id: given[0].id, name: 'Reply', position: 0 })
    expect(junk).toMatchObject({ ...of, name: 'Junk', auto_action: true, position: 1 })
    expect(await labelsNamed(db, 'Junk')).toMatchObject([
        { id: junk.label, user: db.userId, scope: 'personal' },
    ])
})

test('a row of the organization has no user, and its label is shared', async () => {
    const { db, start } = await open('admin', 'org')
    const [name, other] = [`Reply ${app}`, `Junk ${app}`]
    await start(name, other)
    const [first] = await storedOf(db)
    expect(first).toMatchObject({ user: null, scope: 'organization' })
    expect(await labelsNamed(db, name)).toMatchObject([
        { id: first.label, user: null, scope: 'shared' },
    ])
})

test('two rows that change their names with each other keep their ids and labels', async () => {
    const { db, start, save } = await open('member', 'personal')
    const loaded = await start('A', 'B', 'C')
    const before = await storedOf(db)
    const names = ['B', 'A', 'C']
    const next = loaded.map((row, index) => ({ ...row, name: names[index] }))
    expect(await save(next, loaded)).toBeNull()
    const after = await storedOf(db)
    expect(after.map(({ name }) => name)).toEqual(names)
    const keyOf = ({ id, label }: Row) => [id, label]
    expect(after.map(keyOf)).toEqual(before.map(keyOf))
})

test('a new row and a renamed one can take a name that the same save makes free', async () => {
    const { db, start, save } = await open('member', 'personal')
    const [a, b, c] = await start('A', 'B', 'C')
    // `c` goes, `b` takes its name, `a` takes the one of `b`, and a new row before them takes the one of `a`
    const next = [makeRow('A'), { ...a, name: 'B' }, { ...b, name: 'C' }]
    expect(await save(next, [a, b, c])).toBeNull()
    expect(await storedOf(db)).toMatchObject(next.map(({ id, name }) => ({ id, name })))
})

test('a new name keeps the row, and the label keeps its own name', async () => {
    const { db, start, save } = await open('member', 'personal')
    const [reply, junk] = await start('Reply', 'Junk')
    const [, before] = await storedOf(db)
    await save([reply, { ...junk, name: 'Spam' }], [reply, junk])
    const [, after] = await storedOf(db)
    expect(after).toMatchObject({ id: junk.id, name: 'Spam', label: before.label })
    expect(await labelsNamed(db, 'Junk')).toHaveLength(1)
    expect(await labelsNamed(db, 'Spam')).toEqual([])
})

test('a label of the same scope with the same name is used again', async () => {
    // A shared one with the name of another row is of the other scope
    const admin = await openAs('admin')
    const name = `Shared ${app}`
    const shared = { id: newId(), name, color: 'red', scope: 'shared' }
    await insert(clientOf(admin), LABELS, shared)
    const label = { id: newId(), name: 'Bills', color: 'red', scope: 'personal' }
    const { db, save } = await open('member', 'personal', of =>
        insert(clientOf(of), LABELS, { ...label, user: of.userId })
    )

    const [bills, other] = [makeRow('bills'), makeRow(name)]
    expect(await save([bills, other])).toBeNull()
    const [first, second] = await storedOf(db)
    expect(first).toMatchObject({ label: label.id, name: 'Bills' })
    expect(second.label).not.toBe(shared.id)
    expect(await labelsNamed(db, 'bills')).toHaveLength(1)

    // Removed and made again: the label is free for the new row
    await save([other, makeRow('Bills')], [bills, other])
    expect((await storedOf(db))[1]).toMatchObject({ label: label.id })
})

test.each([
    ['member', 'org'],
    ['guest', 'org'],
    ['guest', 'personal'],
] as const)('a refusal leaves no row and no label: %s, %s', async (role, scope) => {
    const { db, save, setError, result } = await open(role, scope)
    const name = `Refused ${app}`
    const refusal = await save([makeRow(name), makeRow('Other')])
    expect(refusal).toMatchObject({ code: 'rule_denied' })
    const message = 'You cannot change these labels.'
    expect(setError).toHaveBeenCalledExactlyOnceWith('root', { type: 'server', message })
    expect(result.current.rows).toEqual([])
    const admin = await openAs('admin')
    for (const of of [db, admin]) {
        expect(await storedOf(of)).toEqual([])
        expect(await labelsNamed(of, name)).toEqual([])
    }
    expect(notices).toEqual([])
})

test('a save keeps what another manager changed after the form started', async () => {
    const { db, start, save, until } = await open('admin', 'org')
    const names = ['Reply', 'Junk', 'Bills'].map(name => `${name} ${app}`)
    const loaded = await start(...names)
    const [reply, junk, bills] = loaded
    const other = await open('owner', 'org')
    const news = makeRow(`News ${app}`)
    await other.save([...loaded, news], loaded)
    await update(clientOf(other.db), TAXONOMY, reply.id, { assign_when: 'A question' })
    await until(({ rows }) => expect(rows[0]).toMatchObject({ assignWhen: 'A question' }))

    await save([{ ...reply, autoAction: true }, junk], [reply, junk, bills])
    const stored = await storedOf(db)
    expect(stored.map(({ id }) => id).sort()).toEqual([reply.id, junk.id, news.id].sort())
    expect(stored.find(({ id }) => id === reply.id)).toMatchObject({
        assign_when: 'A question',
        auto_action: true,
    })
})

test('a row that another manager removed comes back only when this user changed it', async () => {
    const { db, start, save, until } = await open('admin', 'org')
    const loaded = await start(...['Reply', 'Junk', 'Bills', 'News'].map(name => `${name} ${app}`))
    const [reply, junk, bills, news] = loaded
    const other = await open('owner', 'org')
    expect(await other.save([reply, junk], loaded)).toBeNull()
    await until(({ rows }) => expect(rows).toHaveLength(2))

    // The form still has the two removed rows. The user changed one of them, and another row
    const next = [
        news,
        { ...reply, autoAction: true },
        junk,
        { ...bills, assignWhen: 'An invoice' },
    ]
    expect(await save(next, loaded)).toBeNull()
    expect(await storedOf(db)).toMatchObject([
        { id: reply.id, name: reply.name, auto_action: true },
        { id: junk.id, name: junk.name },
        { id: bills.id, name: bills.name, assign_when: 'An invoice' },
    ])
})

test('a save that would leave one label is refused, and says which label is gone', async () => {
    const { db, start, save, until, setError } = await open('admin', 'org')
    const loaded = await start(`Reply ${app}`, `Junk ${app}`)
    const [reply, junk] = loaded
    await remove(clientOf(db), TAXONOMY, junk.id)
    await until(({ rows }) => expect(rows).toHaveLength(1))

    // The form still has two rows, so its own check passes
    const next = [{ ...reply, assignWhen: 'It needs an answer' }, junk]
    const message = `Someone else removed “${junk.name}”. Add another label: the list needs at least 2.`
    expect(await save(next, loaded)).toMatchObject({ message })
    expect(setError).toHaveBeenCalledWith('root', expect.objectContaining({ message }))
    expect(await storedOf(db)).toMatchObject([{ id: reply.id, assign_when: reply.assignWhen }])

    expect(await save([...next, makeRow(`Bills ${app}`)], loaded)).toBeNull()
    expect(await storedOf(db)).toHaveLength(2)
})

test('a name that another manager used shows its refusal at the row, where the row is now', async () => {
    const { db, start, save, until, setError, showRows } = await open('admin', 'org')
    const loaded = await start(`Reply ${app}`, `Junk ${app}`)
    const other = await open('owner', 'org')
    const taken = makeRow(`News ${app}`)
    await other.save([...loaded, taken], loaded)
    await until(({ rows }) => expect(rows).toHaveLength(3))

    const [free, mine] = [makeRow('Free'), makeRow(taken.name)]
    await save([...loaded, free, mine], loaded)
    const message = 'Someone else added this label. Change this name or remove this row.'
    expect(setError).toHaveBeenCalledExactlyOnceWith('rows.3.name', { type: 'server', message })
    expect(await storedOf(db)).toHaveLength(3)
    expect(await labelsNamed(db, 'Free')).toEqual([])

    // The user moves the row during the save
    setError.mockClear()
    const moved = save([...loaded, free, mine], loaded)
    showRows([mine, ...loaded, free])
    await moved
    expect(setError).toHaveBeenCalledExactlyOnceWith('rows.0.name', { type: 'server', message })

    // The user removes the row during the save
    setError.mockClear()
    const removed = save([...loaded, free, mine], loaded)
    showRows([...loaded, free])
    await removed
    const inList = { type: 'server', message: 'This label or name is already in the list.' }
    expect(setError).toHaveBeenCalledExactlyOnceWith('root', inList)
})
