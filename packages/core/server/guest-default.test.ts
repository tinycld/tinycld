// A guest with no row of `core/org_pkg_access` can use what a person shared with them, and nothing else: the share is
// the grant. The rules of `widgets` permit each write, so only the guard of core decides here.
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    insert,
    remove,
    rows,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, text } from '@ferrobase/client/schema'
const all = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    boards: collection({ fields: { title: text() }, rules: all }),
    cards: collection({ fields: { board: text(), title: text() }, rules: all }),
    // No share function: closed to a guest with no row
    labels: collection({ fields: { title: text() }, rules: all }),
    // Its share function fails, and that of \`vague\` gives no \`true\`
    broken: collection({ fields: { title: text() }, rules: all }),
    vague: collection({ fields: { title: text() }, rules: all }),
    shares: collection({ fields: { board: text(), user: text(), role: text() }, rules: all }),
})
`

const SERVER = `
import { hooks, reject, rpc } from 'ferrobase:server'
import { guardPackageWrites, packageAccessOf, packageGrantOf, requirePackageWrite } from '@tinycld/core/server/pkgaccess'

const isEditor = async (board, { user, db }) => {
    const found = await db.find('widgets/shares', {
        where: { board: { _eq: board }, user: { _eq: user.id }, role: { _eq: 'editor' } },
        limit: 1,
    })
    return found.length > 0
}
const ofCard = (card, context) => isEditor(card.board, context)
const ofBoard = (board, context) => isEditor(board.id, context)
const always = { create: () => true, update: () => true, delete: () => true }

guardPackageWrites(
    { hooks, reject },
    'widgets',
    ['widgets/boards', 'widgets/cards', 'widgets/labels', 'widgets/broken', 'widgets/vague', 'widgets/shares'],
    {
        ofShares: {
            'widgets/boards': { update: ofBoard },
            'widgets/cards': { create: ofCard, update: ofCard, delete: ofCard },
            'widgets/broken': { ...always, create: () => Promise.reject(new Error('no answer')) },
            'widgets/vague': { ...always, create: () => 'yes' },
        },
    }
)

rpc.define('widgets.levels', async ({ id }, ctx) => ({
    access: await packageAccessOf(ctx.admin.db, { id }, 'widgets'),
    grant: await packageGrantOf(ctx.admin.db, { id }, 'widgets'),
}))
rpc.define('widgets.makeLoose', async ({ id }, ctx) => {
    await ctx.db.create('widgets/cards', { id, board: undefined, title: 'Loose' })
})
// Full authority: no guard runs, so the code asks first
rpc.define('widgets.makeCard', async ({ id, board, named }, ctx) => {
    const share = named ? () => isEditor(board, { user: ctx.user, db: ctx.db }) : undefined
    await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets', share)
    await ctx.admin.db.create('widgets/cards', { id, board, title: 'Made' })
})
`

const noAccess = { code: 'rejected', reason: 'package_no_access' }
const readOnly = { code: 'rejected', reason: 'package_read_only' }

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: Client

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const setAccess = (user: Client, access: string) =>
    insert(owner, 'core/org_pkg_access', { id: newId(), user: user.id, pkg: 'widgets', access })

const make = (address: string, row: Record<string, string> = {}) =>
    insert(owner, address, { id: newId(), title: 'Bolt', ...row })

async function board(user: Client, role: 'editor' | 'viewer' | null) {
    const made = await make('widgets/boards')
    if (role) {
        await insert(owner, 'widgets/shares', { id: newId(), board: made.id, user: user.id, role })
    }
    return made.id
}

const card = (on: string) => ({ id: newId(), board: on, title: 'Nut' })
const newRow = () => ({ id: newId(), title: 'Nut' })

describe('a guest with no row', () => {
    let guest: Client
    let shared: string
    let seen: string
    let other: string

    beforeAll(async () => {
        guest = await clients.signIn('guest')
        shared = await board(guest, 'editor')
        seen = await board(guest, 'viewer')
        other = await board(guest, null)
    })

    test('writes what a share with the role of a writer covers', async () => {
        const made = await insert(guest, 'widgets/cards', card(shared))
        await update(guest, 'widgets/cards', made.id, { title: 'Screw' })
        await remove(guest, 'widgets/cards', made.id)
        await update(guest, 'widgets/boards', shared, { title: 'Ours' })
    })

    test('writes nothing with the role of a viewer, or with no share', async () => {
        for (const on of [seen, other]) {
            const stored = await make('widgets/cards', { board: on })
            await expect(insert(guest, 'widgets/cards', card(on))).rejects.toMatchObject(noAccess)
            await expect(
                update(guest, 'widgets/cards', stored.id, { title: 'Screw' })
            ).rejects.toMatchObject(noAccess)
            await expect(remove(guest, 'widgets/cards', stored.id)).rejects.toMatchObject(noAccess)
            await expect(
                update(guest, 'widgets/boards', on, { title: 'Ours' })
            ).rejects.toMatchObject(noAccess)
        }
    })

    test('moves no row into a share or out of one', async () => {
        const mine = await make('widgets/cards', { board: shared })
        const theirs = await make('widgets/cards', { board: other })
        await expect(
            update(guest, 'widgets/cards', mine.id, { board: other })
        ).rejects.toMatchObject(noAccess)
        await expect(
            update(guest, 'widgets/cards', theirs.id, { board: shared })
        ).rejects.toMatchObject(noAccess)
    })

    test('makes nothing of their own, and writes no collection with no share function', async () => {
        const label = await make('widgets/labels')
        await expect(insert(guest, 'widgets/boards', newRow())).rejects.toMatchObject(noAccess)
        await expect(remove(guest, 'widgets/boards', shared)).rejects.toMatchObject(noAccess)
        await expect(insert(guest, 'widgets/labels', newRow())).rejects.toMatchObject(noAccess)
        await expect(
            update(guest, 'widgets/labels', label.id, { title: 'Nut' })
        ).rejects.toMatchObject(noAccess)
    })

    // The share function asks for the share of `card.board`, and a query with no value could match the board of another
    test('creates no row that does not name what holds it', async () => {
        const card = { id: newId(), title: 'Loose' }
        await expect(insert(guest, 'widgets/cards', card)).rejects.toThrow()
        const found = await rows(owner, 'widgets/cards')
        expect(found.map(row => row.id)).not.toContain(card.id)
    })

    // Server code can send a field with no value
    test('creates no row whose parent field is `undefined`', async () => {
        const call = guest.connection.call('widgets.makeLoose', { id: newId() })
        await expect(call).rejects.toThrow()
    })

    test('makes no share', async () => {
        const share = { id: newId(), board: other, user: guest.id, role: 'editor' }
        await expect(insert(guest, 'widgets/shares', share)).rejects.toMatchObject(noAccess)
    })

    test('is refused by a share function that fails or does not answer `true`', async () => {
        await expect(insert(guest, 'widgets/broken', newRow())).rejects.toThrow()
        await expect(insert(guest, 'widgets/vague', newRow())).rejects.toMatchObject(noAccess)
        const found = await rows(owner, 'widgets/broken')
        expect(found).toEqual([])
    })

    test('passes code with full authority only when it names the share', async () => {
        const call = (on: string, named: boolean) =>
            guest.connection.call('widgets.makeCard', { id: newId(), board: on, named })
        await call(shared, true)
        await expect(call(shared, false)).rejects.toMatchObject(noAccess)
        await expect(call(seen, true)).rejects.toMatchObject(noAccess)
        await expect(call(other, true)).rejects.toMatchObject(noAccess)
    })

    test('has the level `none` for old code, and `shared` for code that asks for the grant', async () => {
        const levels = await owner.connection.call('widgets.levels', { id: guest.id })
        expect(levels).toEqual({ access: 'none', grant: 'shared' })
    })
})

describe('a row, or another role', () => {
    test.each([
        ['member', null, 'full'],
        ['guest', 'full', 'full'],
        ['guest', 'readonly', 'readonly'],
        ['guest', 'none', 'none'],
        ['member', 'none', 'none'],
    ] as const)('a %s with the row %s has `%s`, also with a share', async (role, row, level) => {
        const user = await clients.signIn(role)
        if (row) await setAccess(user, row)
        const shared = await board(user, 'editor')
        const levels = await owner.connection.call('widgets.levels', { id: user.id })
        expect(levels).toEqual({ access: level, grant: level })
        const writes = [
            insert(user, 'widgets/cards', card(shared)),
            insert(user, 'widgets/boards', newRow()),
        ]
        if (level === 'full') {
            await Promise.all(writes)
            return
        }
        const refusal = level === 'readonly' ? readOnly : noAccess
        for (const write of writes) await expect(write).rejects.toMatchObject(refusal)
    })
})
