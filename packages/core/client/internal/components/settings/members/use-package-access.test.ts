// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import {
    useMemberPackages,
    useSetPackageAccess,
} from '@tinycld/core/client/internal/components/settings/members/use-package-access'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { type Client, insert, rows, testClients } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest'

// No feature package is in this app yet, so the list of the installed ones is made up. The rows and their rules are real;
// `org-pkgaccess.test.ts` shows what each level refuses.
vi.mock('ferrobase:packages', () => {
    const entry = (name: string, label: string | null) => ({
        name,
        version: '1.0.0',
        mount: null,
        nav: label === null ? null : { label, icon: 'box', order: 1 },
        settings: [],
        help: [],
    })
    return {
        packages: [entry('core', null), entry('widgets', 'Widgets'), entry('cogs', null)],
        // `widgets` has shares that a guest can use
        slot: (name: string) => (name === 'core.guestShares' ? [{ package: 'widgets' }] : []),
    }
})

let server: TestServer
let clients: ReturnType<typeof testClients>
let watcher: Client
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    watcher = await clients.signIn('admin')
})
beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})
afterEach(() => {
    cleanup()
    db.close()
})
afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const renderAccess = (person: { id: string; role: string }, as = db) =>
    renderLiveHook(() => ({ ...useMemberPackages(person), set: useSetPackageAccess(person.id) }), {
        db: as,
    })

const saved = async (userId: string) =>
    (await rows(watcher, 'core/org_pkg_access'))
        .filter(({ user }) => user === userId)
        .map(({ pkg, access }) => ({ pkg, access }))

it('lists each installed package but core, by its label, with the level of the role', async () => {
    const { id } = await server.signIn({ role: 'member' })
    const { until } = renderAccess({ id, role: 'member' })
    await until(({ isReady, packages }) => {
        expect(isReady).toBe(true)
        expect(packages).toEqual([
            { name: 'cogs', label: 'cogs', choice: 'default', defaultLevel: 'full' },
            { name: 'widgets', label: 'Widgets', choice: 'default', defaultLevel: 'full' },
        ])
    })
})

it('gives a guest with no level what is shared, only in a package with shares', async () => {
    const { id } = await server.signIn({ role: 'guest' })
    const { until } = renderAccess({ id, role: 'guest' })
    await until(({ isReady, packages }) => {
        expect(isReady).toBe(true)
        expect(packages.map(({ name, defaultLevel }) => [name, defaultLevel])).toEqual([
            ['cogs', 'none'],
            ['widgets', 'shared'],
        ])
    })
})

it.each([
    ['member', 'readonly', 'none'],
    ['guest', 'full', 'readonly'],
] as const)('sets, changes and takes back the level of a %s', async (role, first, second) => {
    const { id } = await server.signIn({ role })
    const { result, until } = renderAccess({ id, role })
    await until(({ isReady }) => expect(isReady).toBe(true))
    for (const choice of [first, second] as const) {
        await act(() => result.current.set.mutateAsync({ pkg: 'widgets', choice }))
        expect(result.current.packages[1]).toMatchObject({ name: 'widgets', choice })
        expect(await saved(id)).toEqual([{ pkg: 'widgets', access: choice }])
    }
    expect(result.current.packages[0].choice).toBe('default')
    await act(() => result.current.set.mutateAsync({ pkg: 'widgets', choice: 'default' }))
    expect(result.current.packages[1].choice).toBe('default')
    expect(await saved(id)).toEqual([])
})

it('gives another person in the same screen the levels of that person', async () => {
    const { id: first } = await server.signIn({ role: 'member' })
    const { id: second } = await server.signIn({ role: 'member' })
    for (const [user, access] of [
        [first, 'readonly'],
        [second, 'none'],
    ]) {
        await insert(watcher, 'core/org_pkg_access', { id: newId(), user, pkg: 'cogs', access })
    }
    const { rerender, until } = renderLiveHook(
        ({ id }: { id: string }) => useMemberPackages({ id, role: 'member' }),
        { db, initialProps: { id: first } }
    )
    await until(({ packages }) => expect(packages[0].choice).toBe('readonly'))
    rerender({ id: second })
    await until(({ packages }) => expect(packages[0].choice).toBe('none'))
})

it('shows a refused write, and the level stays', async () => {
    const notices: ErrorNotice[] = []
    onTestFinished(onErrorNotice(notice => notices.push(notice)))
    // The manager lost the role a moment ago, so the server refuses. A person reads the own rows.
    const { id, token } = await server.signIn({ role: 'member' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const own = openDb({ url: server.url, auth }, id)
    onTestFinished(() => own.close())
    const row = { id: newId(), user: id, pkg: 'cogs', access: 'readonly' }
    await insert(watcher, 'core/org_pkg_access', row)

    const { result, until } = renderAccess({ id, role: 'member' }, own)
    await until(({ packages }) => expect(packages[0].choice).toBe('readonly'))
    for (const [pkg, choice] of [
        ['widgets', 'full'],
        ['cogs', 'full'],
        ['cogs', 'default'],
    ] as const) {
        notices.length = 0
        await act(() => result.current.set.mutateAsync({ pkg, choice }).catch(() => {}))
        expect(notices.map(({ body }) => body)).toEqual([
            'You cannot change the access of this person.',
        ])
        await until(({ packages }) =>
            expect(packages.map(entry => entry.choice)).toEqual(['readonly', 'default'])
        )
    }
    expect(await saved(id)).toEqual([{ pkg: 'cogs', access: 'readonly' }])
})

it('changes the row that another manager made', async () => {
    const { id } = await server.signIn({ role: 'member' })
    const { result, until } = renderAccess({ id, role: 'member' })
    await until(({ isReady }) => expect(isReady).toBe(true))
    await act(() => result.current.set.mutateAsync({ pkg: 'cogs', choice: 'none' }))
    cleanup()
    const other = renderAccess({ id, role: 'member' })
    await other.until(({ packages }) => expect(packages[0].choice).toBe('none'))
    await act(() => other.result.current.set.mutateAsync({ pkg: 'cogs', choice: 'full' }))
    expect(await saved(id)).toEqual([{ pkg: 'cogs', access: 'full' }])
})
