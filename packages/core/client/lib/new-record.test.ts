// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { createLiveQueryCollection, eq } from '@tanstack/db'
import { act, cleanup, renderHook } from '@testing-library/react'
import { LOOK_MS } from '@tinycld/core/client/internal/lib/stored-row'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import schema from '@tinycld/core/schema'
import { insert, rows, update } from '@tinycld/core/server/internal/schema-client'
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

// The refusal of an index on two fields names no field, as the one of a used id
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
