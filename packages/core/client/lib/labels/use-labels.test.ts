// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, MAX_WRITE_WAIT_MS, newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { SERVER_UNREACHED_MESSAGE, UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import {
    useAssignmentsForRecord,
    useLabelMutations,
} from '@tinycld/core/client/lib/labels/use-label-mutations'
import {
    useCanManageLabel,
    useLabels,
    useLabelsForRecord,
} from '@tinycld/core/client/lib/labels/use-labels'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import schema from '@tinycld/core/schema'
import { insert, rows, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// No screen of core puts a label on a record, and no package of core keeps a label from its delete. `widgets` does both.
const SCHEMA = `
import { and, collection, defineSchema, relation, text } from '@ferrobase/client/schema'
const all = () => and()
const rules = { read: all, create: all, update: all, delete: all }
export default defineSchema({
    parts: collection({ fields: { title: text(), label: relation('core/labels', { onDelete: 'restrict' }) }, rules }),
})
`

const PARTS = 'widgets/parts'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

async function openAs(role: string): Promise<Db> {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    return openDb({ url: server.url, auth }, id)
}

beforeEach(async () => {
    db = await openAs('member')
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    db.close()
    stopNotices()
    vi.restoreAllMocks()
})

const render = <T>(hook: () => T, of = db) => renderLiveHook(hook, { db: of })

const labelsOf = (of: Db) => of.context.collection({ package: 'core', collection: schema.labels })

/** A personal label of the user of `of`. */
async function makeLabel(name: string, of = db) {
    const id = newId()
    const color = '#4A86E8'
    const made = labelsOf(of).insert({ id, name, color, scope: 'personal', user: of.userId })
    await made.when('settled')
    return id
}

/** The labels that the server has for the user of `db`, in the order of their ids. */
async function savedLabelRows() {
    const all = await rows({ id: db.userId, connection: db.connection }, 'core/labels')
    return all.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))
}

/** The ids of the labels that the server has on a record, read past the store. */
async function savedLabels(recordId: string, of = db) {
    const reader = { id: of.userId, connection: of.connection }
    const all = await rows(reader, 'core/label_assignments')
    return all.filter(row => row.record_id === recordId).map(row => row.label)
}

/** Puts a label on a record as another page of the user does: the store of `db` does not get the row. */
const assignPastTheStore = (labelId: string, recordId: string) =>
    insert({ id: db.userId, connection: db.connection }, 'core/label_assignments', {
        id: newId(),
        label: labelId,
        user: db.userId,
        collection: PARTS,
        record_id: recordId,
    })

/** For a race that a test cannot hold still, and for a hook that the package of the test does not have. */
const refuseNextWrite = (code: string, message: string) =>
    vi.spyOn(db.connection, 'write').mockRejectedValueOnce(new FerrobaseError(code, message))

/**
 * Ends the next wait of `MAX_WRITE_WAIT_MS` with no delay. Not a fake clock: that one also holds the timers of the
 * connection and of the hooks, and those that are left at its end never run.
 */
function endNextWaitAtOnce() {
    const realSetTimeout = globalThis.setTimeout
    const spy = vi.spyOn(globalThis, 'setTimeout')
    const shortened = (run: () => void, ms?: number) => {
        if (ms !== MAX_WRITE_WAIT_MS) return realSetTimeout(run, ms)
        spy.mockRestore()
        return realSetTimeout(run, 0)
    }
    spy.mockImplementation(shortened as typeof setTimeout)
}

describe('the labels of a record', () => {
    const renderRecord = (recordId: string, collection = PARTS) =>
        render(() => ({
            ...useLabelMutations(),
            onRecord: useLabelsForRecord(recordId, collection),
            assignments: useAssignmentsForRecord(recordId, collection),
        }))

    test('assign and unassign change only this record, and show at once', async () => {
        const labelId = await makeLabel('Bolt')
        const recordId = newId()
        const { result, until } = renderRecord(recordId)
        const elsewhere = renderRecord(recordId, 'widgets/tools')
        act(() => result.current.assignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await until(({ onRecord }) => expect(onRecord.labelIds).toEqual(new Set([labelId])))
        await until(({ onRecord }) =>
            expect(onRecord.labels).toMatchObject([{ id: labelId, name: 'Bolt' }])
        )
        expect(result.current.assignments).toMatchObject([{ label: labelId, user: db.userId }])
        await until(({ assignLabel }) => expect(assignLabel.isSuccess).toBe(true))
        expect(await savedLabels(recordId)).toEqual([labelId])
        expect(elsewhere.result.current.onRecord.labelIds).toEqual(new Set())

        act(() => result.current.unassignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await until(({ onRecord }) => expect(onRecord.labels).toEqual([]))
        await until(({ unassignLabel }) => expect(unassignLabel.isSuccess).toBe(true))
        expect(await savedLabels(recordId)).toEqual([])
        expect(notices).toEqual([])
    })

    test('an unassign directly after an assign reaches the server after it', async () => {
        const labelId = await makeLabel('Quick')
        const recordId = newId()
        const { result } = renderRecord(recordId)
        const write = vi.spyOn(db.connection, 'write')
        const target = { labelId, recordId, collection: PARTS }
        await act(async () => {
            await Promise.all([
                result.current.assignLabel.mutateAsync(target),
                result.current.unassignLabel.mutateAsync(target),
            ])
        })
        expect(write.mock.calls.map(([ops]) => ops[0].op)).toEqual(['insert', 'delete'])
        expect(await savedLabels(recordId)).toEqual([])
        expect(result.current.onRecord.labels).toEqual([])
        expect(notices).toEqual([])
    })

    test('a second assign of the same label writes nothing', async () => {
        const labelId = await makeLabel('Twice')
        const recordId = newId()
        const { result } = renderRecord(recordId)
        const target = { labelId, recordId, collection: PARTS }
        await act(async () => {
            await Promise.all([
                result.current.assignLabel.mutateAsync(target),
                result.current.assignLabel.mutateAsync(target),
            ])
        })
        expect(await savedLabels(recordId)).toEqual([labelId])
        expect(notices).toEqual([])
    })

    // Such as a bulk action on rows that are not on the screen
    test('an unassign of a label that no live query holds removes it too', async () => {
        const labelId = await makeLabel('Far')
        const recordId = newId()
        const target = { labelId, recordId, collection: PARTS }
        await assignPastTheStore(labelId, recordId)
        const { result } = render(() => useLabelMutations())
        // The assign after it waits for its turn, and its own new row stays
        await act(async () => {
            await Promise.all([
                result.current.unassignLabel.mutateAsync(target),
                result.current.assignLabel.mutateAsync(target),
            ])
        })
        expect(await savedLabels(recordId)).toEqual([labelId])
        await act(() => result.current.unassignLabel.mutateAsync(target))
        expect(await savedLabels(recordId)).toEqual([])
        expect(notices).toEqual([])
    })

    test('an assign of a label that is on the record already is a success', async () => {
        const labelId = await makeLabel('There')
        const recordId = newId()
        await assignPastTheStore(labelId, recordId)
        const { result } = render(() => useLabelMutations())
        const target = { labelId, recordId, collection: PARTS }
        await act(() => result.current.assignLabel.mutateAsync(target))
        expect(await savedLabels(recordId)).toEqual([labelId])
        expect(notices).toEqual([])
    })

    test('an unassign of a row that is gone on the server is a success', async () => {
        const labelId = await makeLabel('Raced')
        const recordId = newId()
        const { result } = renderRecord(recordId)
        const target = { labelId, recordId, collection: PARTS }
        await act(() => result.current.assignLabel.mutateAsync(target))
        refuseNextWrite('not_found', 'no such row')
        await act(() => result.current.unassignLabel.mutateAsync(target))
        expect(notices).toEqual([])
    })

    // The wait for its row has no end of its own, and the next changes of labels wait for it
    test('an unassign that gets no row from the server ends with a message, and the next change goes on', async () => {
        const labelId = await makeLabel('Lost')
        const recordId = newId()
        const { result, until } = render(() => useLabelMutations())
        const silent = vi.spyOn(db.connection, 'subscribe').mockReturnValue(() => {})
        endNextWaitAtOnce()
        const target = { labelId, recordId, collection: PARTS }
        act(() => {
            result.current.unassignLabel.mutate(target)
            result.current.assignLabel.mutate(target)
        })
        await waitFor(() => expect(result.current.unassignLabel.isError).toBe(true))
        silent.mockRestore()
        expect(notices.map(({ body }) => body)).toEqual([SERVER_UNREACHED_MESSAGE])
        await until(({ assignLabel }) => expect(assignLabel.isSuccess).toBe(true))
        expect(await savedLabels(recordId)).toEqual([labelId])
    })

    test('a label that the user may not use gives a message, and the row goes away', async () => {
        const stranger = await openAs('member')
        const labelId = await makeLabel('Secret', stranger)
        stranger.close()
        const recordId = newId()
        const { result, until } = renderRecord(recordId)
        act(() => result.current.assignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await until(({ assignLabel }) => expect(assignLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['You cannot use this label.'])
        expect(result.current.onRecord.labelIds).toEqual(new Set())
    })
})

/** The record of a form that opened for a new label. */
const newRecord = () => renderHook(() => useNewRecordId()).result

describe('the list of labels', () => {
    test('has the shared and the own labels, in the order of the names', async () => {
        const admin = await openAs('admin')
        const { result: manager } = render(() => useLabelMutations(), admin)
        // Not inside `act`, which holds the first render until its end
        const [record, second, third] = [newRecord(), newRecord(), newRecord()]
        await act(() =>
            manager.current.createLabel.mutateAsync({
                record: record.current,
                name: 'b',
                color: 'red',
                isShared: true,
            })
        )
        await makeLabel('Hidden', admin)
        const { result, until } = render(() => ({
            ...useLabelMutations(),
            ...useLabels(),
            canManage: useCanManageLabel(),
        }))
        await act(async () => {
            const { mutateAsync } = result.current.createLabel
            await mutateAsync({ record: second.current, name: 'c', color: 'red' })
            await mutateAsync({ record: third.current, name: 'A', color: 'red' })
        })
        await until(({ labels }) => expect(labels.map(({ name }) => name)).toEqual(['A', 'b', 'c']))
        const { labels, labelMap, labelsForIds, canManage } = result.current
        expect(labels.map(label => canManage(label))).toEqual([true, false, true])
        expect(labels.map(({ user }) => user)).toEqual([db.userId, null, db.userId])
        const [first, shared] = labels
        expect(labelMap.get(shared.id)).toBe(shared)
        expect(labelsForIds([shared.id, 'gone', first.id])).toEqual([shared, first])

        // The rule refuses it, also when a screen offers it by mistake
        act(() => result.current.deleteLabel.mutate(shared.id))
        await until(({ deleteLabel }) => expect(deleteLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['You cannot change this label.'])

        const { result: asAdmin, until: untilAdmin } = render(() => useCanManageLabel(), admin)
        await untilAdmin(mayManage => expect(mayManage(shared)).toBe(true))
        expect(asAdmin.current(first)).toBe(false)
        cleanup()
        admin.close()
    })

    // With no list on the screen, the store does not have the label of the first save
    test.each([
        { hasList: true, isStored: true },
        { hasList: false, isStored: true },
        { hasList: true, isStored: false },
    ])('a second save after a lost answer makes one label, with the newest text: %o', async ({
        hasList,
        isStored,
    }) => {
        const { result } = hasList
            ? render(() => ({ ...useLabelMutations(), ...useLabels() }))
            : render(() => useLabelMutations())
        const before = (await savedLabelRows()).length
        const { write } = db.connection
        vi.spyOn(db.connection, 'write').mockImplementationOnce(async (...args) => {
            if (isStored) await write(...args)
            throw new FerrobaseError('unknown_outcome', 'the write may or may not be stored')
        })
        const record = newRecord()
        const { id } = record.current
        const save = (name: string, color: string) =>
            result.current.createLabel.mutateAsync({ record: record.current, name, color })
        await act(() => expect(save('First', 'red')).rejects.toThrow())
        expect(await savedLabelRows()).toHaveLength(before + (isStored ? 1 : 0))
        await act(() => save('Newest', 'blue'))
        const after = await savedLabelRows()
        expect(after).toHaveLength(before + 1)
        expect(after.at(-1)).toMatchObject({ id, name: 'Newest', color: 'blue', user: db.userId })
        expect(notices.map(({ body }) => body)).toEqual([UNKNOWN_OUTCOME_MESSAGE])
    })

    test('a delete reaches a label that no live query holds, and one that is gone is a success', async () => {
        const labelId = await makeLabel('Alone')
        const { result } = render(() => useLabelMutations())
        await act(() => result.current.deleteLabel.mutateAsync(labelId))
        const reader = { id: db.userId, connection: db.connection }
        const ids = (await rows(reader, 'core/labels')).map(({ id }) => id)
        expect(ids).not.toContain(labelId)
        await act(() => result.current.deleteLabel.mutateAsync(labelId))
        expect(notices).toEqual([])
    })

    test('a delete that another page won is a success', async () => {
        const labelId = await makeLabel('Raced')
        const { result, until } = render(() => ({ ...useLabelMutations(), ...useLabels() }))
        await until(({ labelMap }) => expect(labelMap.has(labelId)).toBe(true))
        refuseNextWrite('not_found', 'no such row')
        await act(() => result.current.deleteLabel.mutateAsync(labelId))
        expect(notices).toEqual([])
    })

    // The hook of a package wrote it for the user
    test('a hook that keeps a label gives its own text', async () => {
        const labelId = await makeLabel('Hooked')
        const { result, until } = render(() => ({ ...useLabelMutations(), ...useLabels() }))
        await until(({ labelMap }) => expect(labelMap.has(labelId)).toBe(true))
        refuseNextWrite('rejected', 'Two parts need it.')
        act(() => result.current.deleteLabel.mutate(labelId))
        await waitFor(() => expect(result.current.deleteLabel.isError).toBe(true))
        expect(notices).toMatchObject([
            { title: 'This label is in use', body: 'Two parts need it.' },
        ])
    })

    test('a label that a record of a package holds stays, with a text of core', async () => {
        const labelId = await makeLabel('Held')
        const holder = { id: db.userId, connection: db.connection }
        await insert(holder, PARTS, { id: newId(), title: 'Bolt', label: labelId })
        const { result, until } = render(() => ({ ...useLabelMutations(), ...useLabels() }))
        await until(({ labelMap }) => expect(labelMap.has(labelId)).toBe(true))
        act(() => result.current.deleteLabel.mutate(labelId))
        await until(({ deleteLabel }) => expect(deleteLabel.isError).toBe(true))
        expect(result.current.labelMap.has(labelId)).toBe(true)
        expect(notices).toMatchObject([
            {
                title: 'This label is in use',
                body: 'Remove it from the places that need it, then try again.',
            },
        ])
    })

    test('a change of a label that is gone gives a message', async () => {
        const { result, until } = render(() => useLabelMutations())
        const change = { id: newId(), name: 'x', color: 'red' }
        act(() => result.current.updateLabel.mutate(change))
        await until(({ updateLabel }) => expect(updateLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['This label does not exist now.'])
    })
})
