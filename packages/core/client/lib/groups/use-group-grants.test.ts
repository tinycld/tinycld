// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FerrobaseError, newId } from '@ferrobase/client'
import { useFerrobaseCollection } from '@ferrobase/client/react'
import { startServer } from '@ferrobase/client/testing'
import { eq } from '@tanstack/db'
import { act, cleanup, waitFor } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import schema from '@tinycld/core/client/internal/lib/groups/access-schema.fixture'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useGroupGrants } from '@tinycld/core/client/lib/groups/use-group-grants'
import { useGroupSummary } from '@tinycld/core/client/lib/groups/use-group-summary'
import {
    insert,
    type Role,
    remove,
    rows,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const SCHEMA_FILE = join(import.meta.dirname, '../../internal/lib/groups/access-schema.fixture.ts')
const HELPER_FILE = join(import.meta.dirname, '../../../schema/through-group.ts')
const ACCESS = 'widgets/part_access'

const ROLES = [
    { value: 'editor', label: 'Editor' },
    { value: 'viewer', label: 'Viewer' },
] as const

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    // In the fixture package, the helper is a file of the package, as in a feature
    const schema = readFileSync(SCHEMA_FILE, 'utf8').replace(
        '../../../../schema/through-group',
        './schema/through-group'
    )
    app = makeScratchApp({
        'schema.ts': schema,
        'schema/through-group.ts': readFileSync(HELPER_FILE, 'utf8'),
    })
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

async function openAs(role: Role): Promise<Db> {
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

const clientOf = (of: Db) => ({ id: of.userId, connection: of.connection })

const render = <T, Props>(
    hook: (props: Props) => T,
    { of = db, initialProps }: { of?: Db; initialProps?: Props } = {}
) => renderLiveHook(hook, { db: of, initialProps })

function usePartGrants(part: string) {
    const collection = useFerrobaseCollection({
        package: 'widgets',
        collection: schema.part_access,
    })
    return useGroupGrants({
        collection,
        roles: ROLES,
        queryKey: [part],
        isForResource: grant => eq(grant.part, part),
        buildRow: grant => ({ ...grant, part }),
    })
}

const makePart = async (of = db) =>
    (await insert(clientOf(of), 'widgets/parts', { id: newId(), title: 'Bolt', owner: of.userId }))
        .id

const makeGroup = async () =>
    (await insert(clientOf(db), 'user_groups', { id: newId(), name: `Crew ${newId()}` })).id

const accessOf = async (part: string) =>
    (await rows(clientOf(db), ACCESS)).filter(row => row.part === part)

test('adds, changes and removes the grant of a group on one record', async () => {
    const [part, otherPart, group] = [await makePart(), await makePart(), await makeGroup()]
    // Neither of them is in the list: a grant to a user, and a grant on another record
    await insert(clientOf(db), ACCESS, { id: newId(), part, user: db.userId, role: 'viewer' })
    await insert(clientOf(db), ACCESS, {
        id: newId(),
        part: otherPart,
        group_id: group,
        role: 'viewer',
    })
    const { result, until } = render(() => usePartGrants(part))
    await until(({ isReady }) => expect(isReady).toBe(true))
    expect(result.current.grants).toEqual([])

    act(() => result.current.onAdd(group, 'viewer'))
    await until(({ grants }) => expect(grants).toMatchObject([{ groupId: group, role: 'viewer' }]))
    await until(({ isPending }) => expect(isPending).toBe(false))
    const [{ grantId }] = result.current.grants
    const saved = async () => (await accessOf(part)).filter(row => row.user === null)
    expect(await saved()).toMatchObject([
        { id: grantId, part, user: null, group_id: group, role: 'viewer' },
    ])

    act(() => result.current.onRoleChange(grantId, 'editor'))
    await until(({ grants }) => expect(grants).toMatchObject([{ role: 'editor' }]))
    await until(({ isPending }) => expect(isPending).toBe(false))
    expect(await saved()).toMatchObject([{ id: grantId, role: 'editor' }])

    act(() => result.current.onRemove(grantId))
    await until(({ grants }) => expect(grants).toEqual([]))
    await until(({ isPending }) => expect(isPending).toBe(false))
    expect(await saved()).toEqual([])
    expect(await accessOf(otherPart)).toHaveLength(1)
    expect(notices).toEqual([])
})

test('each refused change shows a message', async () => {
    const [part, group] = [await makePart(), await makeGroup()]
    const { result, until } = render(() => usePartGrants(part))
    act(() => result.current.onAdd(group, 'viewer'))
    await until(({ grants }) => expect(grants).toHaveLength(1))
    await until(({ isPending }) => expect(isPending).toBe(false))
    const [{ grantId }] = result.current.grants
    const refuse = (code: string) =>
        vi
            .spyOn(db.connection, 'write')
            .mockRejectedValueOnce(new FerrobaseError(code, 'text of the server'))

    act(() => result.current.onAdd(group, 'editor'))
    await until(() => expect(notices).toHaveLength(1))
    refuse('not_found')
    act(() => result.current.onRoleChange(grantId, 'editor'))
    await waitFor(() => expect(notices).toHaveLength(2))
    refuse('rule_denied')
    act(() => result.current.onRemove(grantId))
    await waitFor(() => expect(notices).toHaveLength(3))
    expect(notices.map(({ body }) => body)).toEqual([
        'This group has access already.',
        'This group does not have access now.',
        'You cannot change who has access.',
    ])
    await waitFor(() => expect(result.current.grants).toMatchObject([{ grantId, role: 'viewer' }]))

    // Another page removed it already
    refuse('not_found')
    act(() => result.current.onRemove(grantId))
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(notices).toHaveLength(3)
})

test('the summary of a group follows its members, and a guest gets no name', async () => {
    const group = await makeGroup()
    const guest = await openAs('guest')
    const { result, until } = render(() => useGroupSummary(group))
    const { result: ofGuest, until: untilGuest } = render(() => useGroupSummary(group), {
        of: guest,
    })
    await until(summary => expect(summary).toMatchObject({ memberCount: 0, isReady: true }))
    expect(result.current.name).toMatch(/^Crew /)
    await insert(clientOf(db), 'group_members', { id: newId(), group_id: group, user: db.userId })
    await until(({ memberCount }) => expect(memberCount).toBe(1))
    await untilGuest(summary => expect(summary).toMatchObject({ memberCount: 0, isReady: true }))
    expect(ofGuest.current.name).toBe('')
    cleanup()
    guest.close()
})

test('a change of the record shows the grants of the new record', async () => {
    const [part, otherPart, group] = [await makePart(), await makePart(), await makeGroup()]
    await insert(clientOf(db), ACCESS, { id: newId(), part, group_id: group, role: 'viewer' })
    const { result, rerender, until } = render(({ id }: { id: string }) => usePartGrants(id), {
        initialProps: { id: part },
    })
    await until(({ grants }) => expect(grants).toMatchObject([{ role: 'viewer' }]))

    rerender({ id: otherPart })
    // Never the grants of the first record for the second one
    expect(result.current.grants).toEqual([])
    await until(access => expect(access).toMatchObject({ isReady: true, grants: [] }))
    act(() => result.current.onAdd(group, 'editor'))
    await until(({ grants }) => expect(grants).toMatchObject([{ role: 'editor' }]))
    await until(({ isPending }) => expect(isPending).toBe(false))
    expect(await accessOf(otherPart)).toMatchObject([{ group_id: group, role: 'editor' }])
    expect(await accessOf(part)).toMatchObject([{ group_id: group, role: 'viewer' }])
})

test('a load that failed is an error, and not an empty list', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(db.connection, 'subscribe').mockImplementation((_collection, _query, handlers) => {
        queueMicrotask(() => handlers.onError?.(new FerrobaseError('storage', 'The query failed')))
        return () => {}
    })
    const [part, group] = [newId(), newId()]
    const { result } = render(() => ({
        access: usePartGrants(part),
        summary: useGroupSummary(group),
    }))
    expect(result.current.access.isError).toBe(false)
    expect(result.current.summary.isError).toBe(false)
    await waitFor(() => {
        expect(result.current.access).toMatchObject({ isError: true, isReady: false, grants: [] })
        expect(result.current.summary).toMatchObject({ isError: true, isReady: false, name: '' })
    })
    expect(logged).toHaveBeenCalled()
})

// The rules of "Access of a user or a group" in `CONVERSION.md`
test('a member of a group reads what the group has, until the member leaves', async () => {
    const [part, group] = [await makePart(), await makeGroup()]
    const person = await clients.signIn('member')
    const stranger = await clients.signIn('member')
    const sees = async (who: typeof person) =>
        (await rows(who, 'widgets/parts')).some(({ id }) => id === part)
    await insert(clientOf(db), ACCESS, { id: newId(), part, group_id: group, role: 'viewer' })
    expect(await sees(person)).toBe(false)

    const membership = { id: newId(), group_id: group, user: person.id }
    await insert(clientOf(db), 'group_members', membership)
    expect(await sees(person)).toBe(true)
    expect(await sees(stranger)).toBe(false)
    expect(await rows(person, ACCESS)).toMatchObject([{ part, group_id: group }])

    await remove(clientOf(db), 'group_members', membership.id)
    expect(await sees(person)).toBe(false)
})

test('a table without a role does not compile', () => {
    const useWrongTable = () =>
        useGroupGrants({
            // @ts-expect-error the rows have no `role`
            collection: useFerrobaseCollection({ package: 'widgets', collection: schema.tags }),
            roles: ROLES,
            queryKey: [],
            isForResource: () => true,
            buildRow: ({ id }) => ({ id }),
        })
    expect(useWrongTable).toBeTypeOf('function')
})
