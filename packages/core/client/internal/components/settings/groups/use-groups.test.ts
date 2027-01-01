// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { type AggregateHandlers, FerrobaseError, newId } from '@ferrobase/client'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { cleanup } from '@testing-library/react'
import {
    useGroupMembers,
    useGroups,
    useGroupsOfMember,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { useMemberCount } from '@tinycld/core/client/internal/lib/groups/use-member-count'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useGroupSummary } from '@tinycld/core/client/lib/groups/use-group-summary'
import {
    insert,
    remove,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>
let manager: SignedInClient
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    manager = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})

afterEach(() => {
    cleanup()
    db.close()
    vi.restoreAllMocks()
})

const makeGroup = async () =>
    insert(manager, 'user_groups', { id: newId(), name: `Crew ${newId()}`, description: '' })

const addMember = async (group: { id: string }, user: { id: string }) =>
    insert(manager, 'group_members', { id: newId(), group_id: group.id, user: user.id })

/** The memberships that the client holds. */
const loadedMemberships = () => db.context.collection({ collection: ferrobaseSchema.group_members })

test('the list of the groups loads no membership, and each count follows another client', async () => {
    const [first, second] = [await makeGroup(), await makeGroup()]
    await addMember(first, manager)
    const { until } = renderLiveHook(
        () => ({
            groups: useGroups(),
            first: useMemberCount(first.id),
            second: useMemberCount(second.id),
        }),
        { db }
    )
    await until(({ groups }) => {
        const ids = groups.groups.map(({ id }) => id)
        expect(ids).toEqual(expect.arrayContaining([first.id, second.id]))
    })
    await until(counts => expect(counts).toMatchObject({ first: 1, second: 0 }))

    const added = await addMember(second, manager)
    await until(counts => expect(counts).toMatchObject({ first: 1, second: 1 }))
    await remove(manager, 'group_members', added.id)
    await until(counts => expect(counts).toMatchObject({ first: 1, second: 0 }))
    expect(loadedMemberships().size).toBe(0)
})

test('the drawer gets the members of its own group only, with their persons', async () => {
    const [open, other] = [await makeGroup(), await makeGroup()]
    const mine = await addMember(open, manager)
    const others = await addMember(other, manager)
    const { until } = renderLiveHook(() => useGroupMembers(open.id), { db })
    await until(({ members }) =>
        expect(members).toMatchObject([
            { id: mine.id, userId: manager.id, user: { id: manager.id } },
        ])
    )
    expect(loadedMemberships().has(mine.id)).toBe(true)
    expect(loadedMemberships().has(others.id)).toBe(false)

    const late = await clients.signIn('member')
    const added = await addMember(open, late)
    await until(({ members }) => expect(members).toHaveLength(2))
    await remove(manager, 'group_members', added.id)
    await until(({ members }) => expect(members.map(({ id }) => id)).toEqual([mine.id]))
})

test('another group or another person in the same screen gives the rows of that one', async () => {
    const [first, second] = [await makeGroup(), await makeGroup()]
    const person = await clients.signIn('member')
    await addMember(first, manager)
    await addMember(second, person)
    await addMember(second, manager)
    const { rerender, until } = renderLiveHook(
        ({ group, user }: { group: string; user: string }) => ({
            members: useGroupMembers(group).members.map(({ userId }) => userId),
            groups: useGroupsOfMember(user).groups.map(({ id }) => id),
            summary: useGroupSummary(group),
        }),
        { db, initialProps: { group: first.id, user: person.id } }
    )
    await until(({ members, groups, summary }) => {
        expect(members).toEqual([manager.id])
        expect(groups).toEqual([second.id])
        expect(summary).toMatchObject({ name: first.name, memberCount: 1 })
    })
    rerender({ group: second.id, user: manager.id })
    await until(({ members, groups, summary }) => {
        expect(members.toSorted()).toEqual([manager.id, person.id].toSorted())
        expect(groups).toEqual(expect.arrayContaining([first.id, second.id]))
        expect(summary).toMatchObject({ name: second.name, memberCount: 2 })
    })
})

/** Takes the place of the server for the counts. `answer` and `fail` are for the last one that started. */
function heldCounts() {
    const started: AggregateHandlers[] = []
    vi.spyOn(db.connection, 'aggregate').mockImplementation((_address, _query, handlers) => {
        started.push(handlers)
        return () => {}
    })
    const refusal = new FerrobaseError('too_many_groups', 'more than 1000 groups')
    return {
        started,
        answer: async (groupId: string, members: number) =>
            started.at(-1)?.onSnapshot([{ key: [groupId], values: { members } }]),
        fail: async () => started.at(-1)?.onError?.(refusal),
    }
}

test('a count that the server refuses is unknown, and starts again with the next mount only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const group = await makeGroup()
    const { started, answer, fail } = heldCounts()
    const { rerender, until, unmount } = renderLiveHook(
        () => ({ list: useGroups(), count: useMemberCount(group.id) }),
        { db }
    )
    await until(({ list }) => expect(list.isReady).toBe(true), fail)
    rerender()
    // The list itself is there
    await until(({ list, count }) => {
        expect(list.isError).toBe(false)
        expect(list.groups.map(({ id }) => id)).toContain(group.id)
        expect(count).toBeUndefined()
    })
    expect(started).toHaveLength(1)

    unmount()
    const again = renderLiveHook(() => useMemberCount(group.id), { db })
    expect(started).toHaveLength(2)
    await again.until(
        count => expect(count).toBe(7),
        () => answer(group.id, 7)
    )
    expect(logged).toHaveBeenCalled()
})

test('a count that ends later does not stay on the screen with its old number', async () => {
    const group = await makeGroup()
    const { answer, fail } = heldCounts()
    const { until } = renderLiveHook(() => useMemberCount(group.id), { db })
    await until(
        count => expect(count).toBe(7),
        () => answer(group.id, 7)
    )
    await until(count => expect(count).toBeUndefined(), fail)
})

test('a group with too many members is an error, and not an empty group', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(db.connection, 'subscribe').mockImplementation((_address, _query, handlers) => {
        const refusal = new FerrobaseError('too_many_rows', 'more than 10000 rows')
        queueMicrotask(() => handlers.onError?.(refusal))
        return () => {}
    })
    const groupId = newId()
    const { until } = renderLiveHook(() => useGroupMembers(groupId), { db })
    await until(answer => expect(answer).toMatchObject({ isError: true, isReady: false }))
    expect(logged).toHaveBeenCalled()
})
