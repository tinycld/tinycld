// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import {
    useAssignmentsForRecord,
    useLabelMutations,
} from '@tinycld/core/client/lib/labels/use-label-mutations'
import {
    useCanManageLabel,
    useLabels,
    useLabelsForRecord,
} from '@tinycld/core/client/lib/labels/use-labels'
import schema from '@tinycld/core/schema'
import { insert, rows, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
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

const wrapperOf =
    (of: Db) =>
    ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db: of }, children)

const render = <T>(hook: () => T, of = db) => renderHook(hook, { wrapper: wrapperOf(of) })

const labelsOf = (of: Db) => of.context.collection({ package: 'core', collection: schema.labels })

/** A personal label of the user of `of`. */
async function makeLabel(name: string, of = db) {
    const id = newId()
    const color = '#4A86E8'
    const made = labelsOf(of).insert({ id, name, color, scope: 'personal', user: of.userId })
    await made.when('settled')
    return id
}

/** The ids of the labels that the server has on a record, read past the store. */
async function savedLabels(recordId: string, of = db) {
    const reader = { id: of.userId, connection: of.connection }
    const all = await rows(reader, 'core/label_assignments')
    return all.filter(row => row.record_id === recordId).map(row => row.label)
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
        const { result } = renderRecord(recordId)
        const elsewhere = renderRecord(recordId, 'widgets/tools')
        act(() => result.current.assignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await waitFor(() => expect(result.current.onRecord.labelIds).toEqual(new Set([labelId])))
        await waitFor(() =>
            expect(result.current.onRecord.labels).toMatchObject([{ id: labelId, name: 'Bolt' }])
        )
        expect(result.current.assignments).toMatchObject([{ label: labelId, user: db.userId }])
        await waitFor(() => expect(result.current.assignLabel.isSuccess).toBe(true))
        expect(await savedLabels(recordId)).toEqual([labelId])
        expect(elsewhere.result.current.onRecord.labelIds).toEqual(new Set())

        act(() => result.current.unassignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await waitFor(() => expect(result.current.onRecord.labels).toEqual([]))
        await waitFor(() => expect(result.current.unassignLabel.isSuccess).toBe(true))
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
        const { connection, userId } = db
        const target = { labelId, recordId, collection: PARTS }
        await insert({ id: userId, connection }, 'core/label_assignments', {
            id: newId(),
            label: labelId,
            user: userId,
            collection: PARTS,
            record_id: recordId,
        })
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

    test('a label that the user may not use gives a message, and the row goes away', async () => {
        const stranger = await openAs('member')
        const labelId = await makeLabel('Secret', stranger)
        stranger.close()
        const recordId = newId()
        const { result } = renderRecord(recordId)
        act(() => result.current.assignLabel.mutate({ labelId, recordId, collection: PARTS }))
        await waitFor(() => expect(result.current.assignLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['You cannot use this label.'])
        expect(result.current.onRecord.labelIds).toEqual(new Set())
    })
})

describe('the list of labels', () => {
    test('has the shared and the own labels, in the order of the names', async () => {
        const admin = await openAs('admin')
        const { result: manager } = render(() => useLabelMutations(), admin)
        await act(() =>
            manager.current.createLabel.mutateAsync({ name: 'b', color: 'red', isShared: true })
        )
        await makeLabel('Hidden', admin)
        const { result } = render(() => ({
            ...useLabelMutations(),
            ...useLabels(),
            canManage: useCanManageLabel(),
        }))
        await act(async () => {
            await result.current.createLabel.mutateAsync({ name: 'c', color: 'red' })
            await result.current.createLabel.mutateAsync({ name: 'A', color: 'red' })
        })
        await waitFor(() =>
            expect(result.current.labels.map(({ name }) => name)).toEqual(['A', 'b', 'c'])
        )
        const { labels, labelMap, labelsForIds, canManage } = result.current
        expect(labels.map(label => canManage(label))).toEqual([true, false, true])
        expect(labels.map(({ user }) => user)).toEqual([db.userId, null, db.userId])
        const [first, shared] = labels
        expect(labelMap.get(shared.id)).toBe(shared)
        expect(labelsForIds([shared.id, 'gone', first.id])).toEqual([shared, first])

        // The rule refuses it, also when a screen offers it by mistake
        act(() => result.current.deleteLabel.mutate(shared.id))
        await waitFor(() => expect(result.current.deleteLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['You cannot change this label.'])

        const { result: asAdmin } = render(() => useCanManageLabel(), admin)
        await waitFor(() => expect(asAdmin.current(shared)).toBe(true))
        expect(asAdmin.current(first)).toBe(false)
        cleanup()
        admin.close()
    })

    test('a label that a record of a package holds stays, with the text of the server', async () => {
        const labelId = await makeLabel('Held')
        const holder = { id: db.userId, connection: db.connection }
        await insert(holder, PARTS, { id: newId(), title: 'Bolt', label: labelId })
        const { result } = render(() => ({ ...useLabelMutations(), ...useLabels() }))
        await waitFor(() => expect(result.current.labelMap.has(labelId)).toBe(true))
        act(() => result.current.deleteLabel.mutate(labelId))
        await waitFor(() => expect(result.current.deleteLabel.isError).toBe(true))
        expect(result.current.labelMap.has(labelId)).toBe(true)
        expect(notices).toHaveLength(1)
        expect(notices[0].body).toMatch(/^This label is in use\. .*cannot be deleted/)
    })

    test('a change of a label that is gone gives a message', async () => {
        const { result } = render(() => useLabelMutations())
        const change = { id: newId(), name: 'x', color: 'red' }
        act(() => result.current.updateLabel.mutate(change))
        await waitFor(() => expect(result.current.updateLabel.isError).toBe(true))
        expect(notices.map(({ body }) => body)).toEqual(['This label does not exist now.'])
    })
})
