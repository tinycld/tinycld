// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { useFormAdmin } from '@tinycld/core/client/internal/lib/forms/use-form-admin'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { rows, update } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

let server: TestServer
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    stopNotices()
    vi.restoreAllMocks()
    db.close()
})

const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

const reader = () => ({ id: db.userId, connection: db.connection })

/** The forms of the server whose name has `mark`: the tests share one server. */
const savedForms = async (mark: string) =>
    (await rows(reader(), 'core/forms')).filter(({ name }) => String(name).includes(mark))

/** The next write gets no answer. With `isStored`, the server has it. */
function loseNextAnswer(isStored: boolean) {
    // The log has each failure that no form shows
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { write } = db.connection
    vi.spyOn(db.connection, 'write').mockImplementationOnce(async (...args) => {
        if (isStored) await write(...args)
        throw NO_ANSWER
    })
}

/** The list of the forms, with the record of one open of the dialog, or of one row. */
async function openList() {
    const { result, until } = renderLiveHook(() => useFormAdmin(WEB_FORM_HOST_KEY), { db })
    // The server makes the default form
    await until(({ defaultForm }) => expect(defaultForm).toBeDefined())
    const record = renderHook(() => useNewRecordId()).result
    const create = (name: string) =>
        result.current.create.mutateAsync({ name, record: record.current })
    const duplicate = (sourceId: string) =>
        result.current.duplicate.mutateAsync({ sourceId, record: record.current })
    return { create, duplicate, until }
}

describe.each([true, false])('after a lost answer, with the form on the server: %s', isStored => {
    test('a second press makes no second form, and the newest name wins', async () => {
        const mark = newId().toLowerCase()
        const { create } = await openList()
        loseNextAnswer(isStored)
        await act(() => expect(create(`First ${mark}`)).rejects.toBe(NO_ANSWER))
        expect(notices).toMatchObject([{ body: UNKNOWN_OUTCOME_MESSAGE }])
        expect(await savedForms(mark)).toHaveLength(isStored ? 1 : 0)
        const id = await act(() => create(` Newest ${mark} `))
        // The slug is that of a form that got this name at once
        expect(await savedForms(mark)).toMatchObject([
            { id, name: `Newest ${mark}`, slug: `newest_${mark}` },
        ])
    })

    test('a second press with the same name keeps the slug', async () => {
        const mark = newId().toLowerCase()
        const { create } = await openList()
        loseNextAnswer(isStored)
        await act(() => expect(create(`Same ${mark}`)).rejects.toBe(NO_ANSWER))
        const id = await act(() => create(`Same ${mark}`))
        expect(await savedForms(mark)).toMatchObject([{ id, slug: `same_${mark}` }])
    })

    test('a second duplicate of the same form makes no second copy', async () => {
        const mark = newId().toLowerCase()
        const { create, duplicate, until } = await openList()
        const sourceId = await act(() => create(`Source ${mark}`))
        await until(({ forms }) => expect(forms.map(({ id }) => id)).toContain(sourceId))
        loseNextAnswer(isStored)
        await act(() => expect(duplicate(sourceId)).rejects.toBe(NO_ANSWER))
        const id = await act(() => duplicate(sourceId))
        const copies = (await savedForms(mark)).filter(form => form.id !== sourceId)
        expect(copies).toMatchObject([{ id, name: `Source ${mark} copy` }])
    })
})

test('a second press with the same name keeps the name that another person gave since', async () => {
    const mark = newId().toLowerCase()
    const { create } = await openList()
    loseNextAnswer(true)
    await act(() => expect(create(`First ${mark}`)).rejects.toBe(NO_ANSWER))
    const [{ id }] = await savedForms(mark)
    await update(reader(), 'core/forms', String(id), { name: `Theirs ${mark}` })
    expect(await act(() => create(`First ${mark}`))).toBe(id)
    expect(await savedForms(mark)).toMatchObject([{ id, name: `Theirs ${mark}` }])
})

test('a second duplicate keeps what a person changed in the copy since', async () => {
    const mark = newId().toLowerCase()
    const { create, duplicate, until } = await openList()
    const sourceId = await act(() => create(`Source ${mark}`))
    await until(({ forms }) => expect(forms.map(({ id }) => id)).toContain(sourceId))
    loseNextAnswer(true)
    await act(() => expect(duplicate(sourceId)).rejects.toBe(NO_ANSWER))
    const copy = (await savedForms(mark)).find(form => form.id !== sourceId)
    await update(reader(), 'core/forms', String(copy?.id), { name: `Edited ${mark}` })
    expect(await act(() => duplicate(sourceId))).toBe(copy?.id)
    const names = (await savedForms(mark)).map(({ name }) => name)
    expect(names.sort()).toEqual([`Edited ${mark}`, `Source ${mark}`])
})

test('two forms and two copies, when each save gets its answer', async () => {
    const mark = newId().toLowerCase()
    const { create, duplicate, until } = await openList()
    const first = await act(() => create(`Form ${mark}`))
    await act(() => create(`Form ${mark}`))
    await until(({ forms }) => expect(forms.map(({ id }) => id)).toContain(first))
    await act(() => duplicate(first))
    await act(() => duplicate(first))
    expect(await savedForms(mark)).toHaveLength(4)
})
