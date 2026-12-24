// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { ARRIVAL_MS, saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import schema from '@tinycld/core/schema'
import { insert, rows } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

test('the id stays the same for the life of a form, and the next record gets another one', () => {
    const { result, rerender } = renderHook(() => useNewRecordId())
    const first = result.current.id
    rerender()
    expect(result.current.id).toBe(first)
    act(() => result.current.renew())
    const second = result.current.id
    expect(second).not.toBe(first)
    rerender()
    expect(result.current.id).toBe(second)
    expect(renderHook(() => useNewRecordId()).result.current.id).not.toBe(second)
})

describe('saveNewRecord', () => {
    let server: TestServer
    let db: Db

    beforeAll(async () => {
        server = await startCoreServer()
    })

    afterAll(() => server?.stop())

    beforeEach(async () => {
        const { id, token } = await server.signIn({ role: 'member' })
        const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
        db = openDb({ url: server.url, auth }, id)
    })

    afterEach(() => {
        vi.restoreAllMocks()
        db.close()
    })

    const reader = () => ({ id: db.userId, connection: db.connection })
    const rowOf = (id: string, name: string) =>
        ({ id, name, color: 'red', scope: 'personal', user: db.userId }) as const

    /** The save of a form that makes a label. No live query holds the labels. */
    function save(id: string, name: string) {
        const labels = db.context.collection({ package: 'core', collection: schema.labels })
        return saveNewRecord(labels, id, {
            insert: () => labels.insert(rowOf(id, name)),
            change: () =>
                labels.update(id, draft => {
                    draft.name = name
                }),
        })
    }

    const savedNames = async () => (await rows(reader(), 'core/labels')).map(({ name }) => name)

    test('changes the record that the server has already', async () => {
        const id = newId()
        await insert(reader(), 'core/labels', rowOf(id, 'First'))
        await save(id, 'Newest')
        expect(await savedNames()).toEqual(['Newest'])
    })

    test('a refusal of the change is the error of the save', async () => {
        const id = newId()
        await insert(reader(), 'core/labels', rowOf(id, 'First'))
        await expect(save(id, '')).rejects.toMatchObject({ code: 'rule_denied' })
        expect(await savedNames()).toEqual(['First'])
    })

    test('a value that is taken is no lost answer', async () => {
        const taken = new FerrobaseError('conflict', 'taken', undefined, { field: 'name' })
        const write = vi.spyOn(db.connection, 'write').mockRejectedValueOnce(taken)
        const subscribe = vi.spyOn(db.connection, 'subscribe')
        await expect(save(newId(), 'Taken')).rejects.toBe(taken)
        expect(write).toHaveBeenCalledTimes(1)
        expect(subscribe).not.toHaveBeenCalled()
    })

    // Such as a unique index on two fields, whose refusal names no field
    test('a conflict with no record of this id ends with the conflict', async () => {
        const conflict = new FerrobaseError('conflict', 'taken')
        vi.spyOn(db.connection, 'write').mockRejectedValueOnce(conflict)
        const realSetTimeout = globalThis.setTimeout
        // Not a fake clock: that one also holds the timers of the connection
        const shortened = (run: () => void, ms?: number) =>
            realSetTimeout(run, ms === ARRIVAL_MS ? 0 : ms)
        vi.spyOn(globalThis, 'setTimeout').mockImplementation(shortened as typeof setTimeout)
        await expect(save(newId(), 'Taken')).rejects.toBe(conflict)
        expect(await savedNames()).toEqual([])
    })
})
