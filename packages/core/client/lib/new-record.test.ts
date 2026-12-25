// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { createLiveQueryCollection, eq } from '@tanstack/db'
import { act, cleanup, renderHook } from '@testing-library/react'
import { LOOK_MS } from '@tinycld/core/client/internal/lib/stored-row'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { atomic } from '@tinycld/core/client/lib/mutations'
import { rowChangesSince, saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import schema from '@tinycld/core/schema'
import { insert, remove, rows, update } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

let server: TestServer
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    db.close()
})

const reader = () => ({ id: db.userId, connection: db.connection })
const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

const groupsOfPage = () => db.context.collection({ collection: ferrobaseSchema.user_groups })

/** The form of a group, whose name is unique. No live query holds the groups, so the store has none of them. */
function openGroupForm() {
    const groups = groupsOfPage()
    const { result } = renderHook(() => useNewRecordId())
    const save = (name: string, description: string | null = null) =>
        saveNewRecord(groups, result.current, {
            values: { name, description },
            insert: id => groups.insert({ id, name, description }),
            change: (id, changed) =>
                groups.update(id, draft => {
                    Object.assign(draft, changed)
                }),
        })
    return { record: result, save }
}

/** The groups of the server whose name has `mark`: the tests share one server. */
const savedGroups = async (mark: string) =>
    (await rows(reader(), 'user_groups')).filter(({ name }) => String(name).includes(mark))

const nameTaken = (name: string) => insert(reader(), 'user_groups', { id: newId(), name })

/** The next write gets no answer. With `isStored`, the server has it. */
function loseNextAnswer({ isStored }: { isStored: boolean }) {
    const { write } = db.connection
    const writes = vi.spyOn(db.connection, 'write')
    let send = (): Promise<unknown> => Promise.resolve()
    writes.mockImplementationOnce(async (...args) => {
        send = () => write(...args)
        if (isStored) await send()
        throw NO_ANSWER
    })
    /** `arriveNow` sends the lost write now, as a slow network does. */
    return { writes, write, arriveNow: () => send() }
}

/** The first save of the form, which gets no answer. */
async function openAfterLostAnswer(name: string, { isStored }: { isStored: boolean }) {
    const form = openGroupForm()
    const { id } = form.record.current
    const lost = loseNextAnswer({ isStored })
    await act(() => expect(form.save(name)).rejects.toBe(NO_ANSWER))
    expect(form.record.current).toMatchObject({ id, isMaybeSaved: true })
    return { ...form, ...lost, id }
}

describe('a save after a lost answer', () => {
    // With the same name, the refusal of a second insert would name the name, and not the id
    test.each(['First', 'Newest'])('changes the own record: %s', async second => {
        const mark = newId()
        const { id, save } = await openAfterLostAnswer(`First ${mark}`, { isStored: true })
        await act(() => save(`${second} ${mark}`))
        expect(await savedGroups(mark)).toMatchObject([{ id, name: `${second} ${mark}` }])
    })

    test('inserts the record when the server does not have it', async () => {
        const mark = newId()
        const { id, save } = await openAfterLostAnswer(`First ${mark}`, { isStored: false })
        await act(() => save(`Newest ${mark}`))
        expect(await savedGroups(mark)).toMatchObject([{ id, name: `Newest ${mark}` }])
    })

    test('changes the own record when the lost write comes just before the second one', async () => {
        const mark = newId()
        const name = `Same ${mark}`
        const form = await openAfterLostAnswer(name, { isStored: false })
        form.writes.mockImplementationOnce(async (...args) => {
            await form.arriveNow()
            return form.write(...args)
        })
        await act(() => form.save(name))
        expect(await savedGroups(mark)).toMatchObject([{ id: form.id }])
    })

    test('asks the server again when the screen has an old answer for the id', async () => {
        const mark = newId()
        const name = `Same ${mark}`
        const { id, save, arriveNow } = await openAfterLostAnswer(name, { isStored: false })
        const { subscribe } = db.connection
        const ignore = () => {}
        vi.spyOn(db.connection, 'subscribe').mockImplementationOnce((address, query, handlers) => {
            const deaf = { ...handlers, onDelta: ignore, onInsert: ignore, onUpdate: ignore }
            return subscribe(address, query, deaf)
        })
        const ofScreen = createLiveQueryCollection({
            query: q => q.from({ row: groupsOfPage() }).where(({ row }) => eq(row.id, id)),
        })
        expect(await ofScreen.toArrayWhenReady()).toEqual([])
        await arriveNow()
        await act(() => save(name))
        expect(await savedGroups(mark)).toMatchObject([{ id }])
        await ofScreen.cleanup()
    })

    test.each([true, false])('tells a name of another record, stored: %s', async isStored => {
        const mark = newId()
        const { save } = await openAfterLostAnswer(`First ${mark}`, { isStored })
        await nameTaken(`Taken ${mark}`)
        const refusal = { code: 'conflict', field: 'name' }
        await act(() => expect(save(`Taken ${mark}`)).rejects.toMatchObject(refusal))
        expect(await savedGroups(mark)).toHaveLength(isStored ? 2 : 1)
    })

    test('writes nothing when the server does not tell if it has the record', async () => {
        const mark = newId()
        const form = await openAfterLostAnswer(`First ${mark}`, { isStored: true })
        const silent = vi.spyOn(db.connection, 'subscribe').mockReturnValue(() => {})
        const realSetTimeout = globalThis.setTimeout
        // Not a fake clock: that one also holds the timers of the connection
        const shortened = (run: () => void, ms?: number) =>
            realSetTimeout(run, ms === LOOK_MS ? 0 : ms)
        vi.spyOn(globalThis, 'setTimeout').mockImplementation(shortened as typeof setTimeout)
        const unknown = { code: 'unknown_outcome' }
        await act(() => expect(form.save(`Newest ${mark}`)).rejects.toMatchObject(unknown))
        expect(form.writes).toHaveBeenCalledTimes(1)
        expect(form.record.current).toMatchObject({ id: form.id, isMaybeSaved: true })
        silent.mockRestore()
    })
})

test('two saves of a form that stays open make two records', async () => {
    const mark = newId()
    const { record, save } = openGroupForm()
    const first = record.current.id
    await act(() => save(`One ${mark}`))
    expect(record.current.id).not.toBe(first)
    await act(() => save(`Two ${mark}`))
    const names = (await savedGroups(mark)).map(({ name }) => name)
    expect(names.sort()).toEqual([`One ${mark}`, `Two ${mark}`])
})

test('two presses at one time make one record', async () => {
    const mark = newId()
    const { save } = openGroupForm()
    await act(() => Promise.all([save(`Twice ${mark}`), save(`Twice ${mark}`)]))
    expect(await savedGroups(mark)).toHaveLength(1)
})

test('a refused save keeps the id, and asks the server for no record', async () => {
    const mark = newId()
    const { record, save } = openGroupForm()
    const { id } = record.current
    await nameTaken(`Taken ${mark}`)
    const subscribe = vi.spyOn(db.connection, 'subscribe')
    const refusal = { code: 'conflict', field: 'name' }
    await act(() => expect(save(`Taken ${mark}`)).rejects.toMatchObject(refusal))
    expect(subscribe).not.toHaveBeenCalled()
    expect(record.current).toMatchObject({ id, isMaybeSaved: false })
    await act(() => save(`Free ${mark}`))
    expect(await savedGroups(`Free ${mark}`)).toMatchObject([{ id }])
})

test('a save after a lost one writes only what the user changed since', async () => {
    const mark = newId()
    const { record, save } = openGroupForm()
    const { id } = record.current
    loseNextAnswer({ isStored: true })
    await act(() => expect(save(`Mine ${mark}`, 'Mine')).rejects.toBe(NO_ANSWER))
    await update(reader(), 'user_groups', id, { name: `Theirs ${mark}` })
    await act(() => save(`Mine ${mark}`, 'Newest'))
    expect(await savedGroups(mark)).toMatchObject([
        { id, name: `Theirs ${mark}`, description: 'Newest' },
    ])
})

test('a value goes back to that of the first lost save when the second one is lost too', async () => {
    const mark = newId()
    const { save } = openGroupForm()
    loseNextAnswer({ isStored: true })
    await act(() => expect(save(`First ${mark}`)).rejects.toBe(NO_ANSWER))
    loseNextAnswer({ isStored: true })
    await act(() => expect(save(`Second ${mark}`)).rejects.toBe(NO_ANSWER))
    await act(() => save(`First ${mark}`))
    expect(await savedGroups(mark)).toMatchObject([{ name: `First ${mark}` }])
})

interface Line {
    id: string
    record_id: string
}

/** A label with rows that belong to it: the things that have the label. */
function openLabelForm({ namesRows = true } = {}) {
    const labels = db.context.collection({ package: 'core', collection: schema.labels })
    const items = db.context.collection({ package: 'core', collection: schema.label_assignments })
    const { result } = renderHook(() => useNewRecordId())
    const rowOf = (line: Line) => ({ ...line, user: db.userId, collection: 'tests' })
    const save = (lines: Line[]) => {
        const values = { name: `Lines ${result.current.id}`, lines: lines.map(rowOf) }
        return saveNewRecord(labels, result.current, {
            values,
            rows: namesRows
                ? { lines: { collection: items, parent: 'label', position: null } }
                : undefined,
            insert: id =>
                atomic(() => {
                    labels.insert({ id, name: values.name, color: 'red', scope: 'shared' })
                    for (const line of values.lines) items.insert({ ...line, label: id })
                }),
            change: (id, changed) =>
                labels.update(id, draft => {
                    if (changed.name !== undefined) draft.name = changed.name
                }),
        })
    }
    return { record: result, save }
}

const linesOf = async (label: string) =>
    (await rows(reader(), 'core/label_assignments'))
        .filter(row => row.label === label)
        .map(row => String(row.record_id))
        .sort()

async function labelAfterLostAnswer(lines: Line[], { isStored = true, namesRows = true } = {}) {
    const form = openLabelForm({ namesRows })
    const { id } = form.record.current
    loseNextAnswer({ isStored })
    await act(() => expect(form.save(lines)).rejects.toBe(NO_ANSWER))
    return { ...form, id }
}

describe('a save of rows after a lost answer', () => {
    test.each([true, false])('has each change of the user, stored: %s', async isStored => {
        const [kept, changed, removed, added] = [newId(), newId(), newId(), newId()]
        const sent = [
            { id: kept, record_id: 'kept' },
            { id: changed, record_id: 'before' },
            { id: removed, record_id: 'removed' },
        ]
        const { id, save } = await labelAfterLostAnswer(sent, { isStored })
        await act(() =>
            save([
                { id: kept, record_id: 'kept' },
                { id: changed, record_id: 'after' },
                { id: added, record_id: 'added' },
            ])
        )
        expect(await linesOf(id)).toEqual(['added', 'after', 'kept'])
    })

    test('keeps what another person did to the rows that the user did not change', async () => {
        const [mine, theirs, gone] = [newId(), newId(), newId()]
        const sent = [
            { id: mine, record_id: 'mine' },
            { id: theirs, record_id: 'their before' },
            { id: gone, record_id: 'gone' },
        ]
        const { id, save } = await labelAfterLostAnswer(sent)
        await update(reader(), 'core/label_assignments', theirs, { record_id: 'their after' })
        await remove(reader(), 'core/label_assignments', gone)
        const added = { id: newId(), label: id, user: db.userId, collection: 'tests' }
        await insert(reader(), 'core/label_assignments', { ...added, record_id: 'their new' })
        await act(() => save([{ id: mine, record_id: 'changed' }, ...sent.slice(1)]))
        expect(await linesOf(id)).toEqual(['changed', 'their after', 'their new'])
    })

    test('is refused when rows changed and nothing names their collection', async () => {
        const row = newId()
        const { id, record, save } = await labelAfterLostAnswer(
            [{ id: row, record_id: 'before' }],
            { namesRows: false }
        )
        await act(() => expect(save([{ id: row, record_id: 'after' }])).rejects.toThrow('rows'))
        expect(await linesOf(id)).toEqual(['before'])
        expect(record.current).toMatchObject({ id, isMaybeSaved: true })
    })
})

describe('the changes of rows with a position column', () => {
    const a = { id: 'a', qty: 1, position: 0 }
    const b = { id: 'b', qty: 1, position: 1 }
    const without =
        (...gone: string[]) =>
        (id: string) =>
            !gone.includes(id)

    test('a sent row that only moved does not come back after another person removed it', () => {
        const changes = rowChangesSince([{ ...b, position: 0 }], [[a, b]], without('b'), 'position')
        expect(changes).toEqual({ insert: [], update: [], remove: ['a'] })
    })

    test('a stored row that moved gets its new position', () => {
        const changes = rowChangesSince([{ ...b, position: 0 }], [[a, b]], without(), 'position')
        expect(changes.update).toEqual([{ id: 'b', changed: { position: 0 } }])
    })

    test('a stored row that only a later lost save had gets only the changed cells', () => {
        const sent = [[a], [a, b]]
        const changed = rowChangesSince([a, { ...b, qty: 2 }], sent, without(), 'position')
        expect(changed.update).toEqual([{ id: 'b', changed: { qty: 2 } }])
        // Another person can have changed a cell that the user did not change
        expect(rowChangesSince([a, b], sent, without(), 'position').update).toEqual([])
    })

    test('a row that the user changed, or that not each lost save had, is inserted', () => {
        const changed = { ...b, qty: 2, position: 0 }
        expect(rowChangesSince([changed], [[a, b]], without('b'), 'position').insert).toEqual([
            changed,
        ])
        const moved = { ...b, position: 0 }
        expect(rowChangesSince([moved], [[a], [a, b]], without('b'), 'position').insert).toEqual([
            moved,
        ])
    })
})

// The refusal of an index on two fields names no field, as the one of a used id
// The value of a picked file is an id of the page, which no record can take
test('a value with a file that waits for its upload is refused before anything is stored', async () => {
    const [waiting = ''] = usePendingFiles
        .getState()
        .add([{ name: 'a.txt', type: 'text/plain', size: 1, file: new File(['a'], 'a.txt') }])
    const writes = vi.spyOn(db.connection, 'write')
    const { save } = openGroupForm()
    await act(() => expect(save('waiting', waiting)).rejects.toThrow('useSaveRecordWithFiles'))
    expect(writes).not.toHaveBeenCalled()
    usePendingFiles.getState().clear()
})

test('a clash of an index on two fields is told at once', async () => {
    const setting = { app: 'core', name: newId(), value: 'first' }
    await insert(reader(), 'core/settings', { id: newId(), ...setting })
    const settings = db.context.collection({ package: 'core', collection: schema.settings })
    const { result } = renderHook(() => useNewRecordId())
    const subscribe = vi.spyOn(db.connection, 'subscribe')
    const save = () =>
        saveNewRecord(settings, result.current, {
            values: { value: setting.value },
            insert: id => settings.insert({ id, ...setting }),
            change: id =>
                settings.update(id, draft => {
                    draft.value = setting.value
                }),
        })
    const refusal = { code: 'conflict', field: undefined }
    await act(() => expect(save()).rejects.toMatchObject(refusal))
    expect(subscribe).not.toHaveBeenCalled()
})
