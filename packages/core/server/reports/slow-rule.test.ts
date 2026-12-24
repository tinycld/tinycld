// A read rule can stop each index of its collection in a SQL read. The check looks at the plan that the server makes.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

const START = `
import {
    and, collection, defineSchema, eq, exists, int, or, relation, text, user,
} from '@ferrobase/client/schema'

const grants = collection({
    fields: {
        user: relation('users', { required: true, onDelete: 'cascade' }),
        company: text({ required: true }),
        branch: text({ required: true }),
    },
    indexes: [{ fields: ['user', 'company'] }],
    rules: {},
})
const fields = {
    owner: relation('users', { onDelete: 'cascade' }),
    company: text(),
    branch: text(),
    day: int(),
}
const read = rule => collection({ fields, indexes: [{ fields: ['day'] }], rules: { read: rule } })
const inCompany = row =>
    exists(grants, g => and(eq(g.user, user.id), eq(g.company, row.company)))
const inBranch = row => exists(grants, g => and(eq(g.user, user.id), eq(g.branch, row.branch)))
const inBoth = row =>
    exists(grants, g =>
        and(eq(g.user, user.id), eq(g.company, row.company), eq(g.branch, row.branch)))
`

const FAST = `${START}
export default defineSchema({
    grants,
    owned: read(row => eq(row.owner, user.id)),
    one_field: read(inCompany),
    owned_or_one_field: read(row => or(eq(row.owner, user.id), inCompany(row))),
    two_grants: read(row => and(inCompany(row), inBranch(row))),
})
`

const SLOW = `${START}
export default defineSchema({
    grants,
    two_fields: read(inBoth),
    owned_or_two_fields: read(row => or(eq(row.owner, user.id), inBoth(row))),
    open_to_admins: read(row => or(eq(user.role, 'admin'), inBoth(row))),
})
`

const serverOf = (name: string) => `
import { routes } from 'ferrobase:server'
import { slowRuleOf } from '@tinycld/core/server/reports/slow-rule'

routes.get('/slow/:collection', async (request, ctx) => {
    const table = '${name}/' + ctx.params.collection
    return Response.json(await ctx.db.read(read => slowRuleOf(read, read.table(table))))
})
routes.post('/grants/:count', async (request, ctx) => {
    const { count } = ctx.params
    await ctx.admin.db.batch(Array.from({ length: Number(count) }, (_, i) => ({
        create: '${name}/grants',
        record: { user: ctx.user.id, company: 'c' + i, branch: 'b' + i },
    })))
    return new Response(null, { status: 204 })
})
`

const SPROCKETS_MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'sprockets',
    version: '1.0.0',
    description: 'Sprockets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`

let app: ScratchApp
let server: TestServer
let none: SignedIn
let some: SignedIn
let many: SignedIn
let admin: SignedIn

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': FAST, 'server/index.ts': serverOf('widgets') })
    const files = {
        'sprockets/manifest.ts': SPROCKETS_MANIFEST,
        'sprockets/schema.ts': SLOW,
        'sprockets/server/index.ts': serverOf('sprockets'),
    }
    for (const [path, text] of Object.entries(files)) {
        const file = join(app.dir, 'packages', path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
    addPage(app)
    for (const name of ['widgets', 'sprockets']) {
        app.run(['migrate', 'generate', '--package', name, '--name', 'init'])
    }
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    none = await server.signIn({ role: 'member' })
    some = await server.signIn({ role: 'member' })
    many = await server.signIn({ role: 'member' })
    admin = await server.signIn({ role: 'admin' })
    // The server lists 64 grants in the statement, and reads a longer list from JSON
    for (const [user, count] of [
        [some, 2],
        [many, 65],
    ] as const) {
        for (const name of ['widgets', 'sprockets']) {
            const path = `/api/${name}/grants/${count}`
            expect((await user.fetch(path, { method: 'POST' })).status).toBe(204)
        }
    }
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function slowRule(user: SignedIn, address: string) {
    const [name, collection] = address.split('/')
    const answer = await user.fetch(`/api/${name}/slow/${collection}`)
    expect(answer.status).toBe(200)
    return answer.json()
}

test.each([
    'owned',
    'one_field',
    'owned_or_one_field',
    'two_grants',
])('the rule of `%s` keeps the indexes, for a reader with no grant, some and many', async collection => {
    for (const user of [none, some, many]) {
        expect(await slowRule(user, `widgets/${collection}`)).toBeNull()
    }
})

test.each([
    'two_fields',
    'owned_or_two_fields',
    'open_to_admins',
])('the rule of `%s` stops the indexes, for a reader with no grant, some and many', async collection => {
    for (const user of [none, some, many]) {
        expect(await slowRule(user, `sprockets/${collection}`)).toContain('CORRELATED')
    }
})

test('a reader for whom the rule is always true does not show the fault', async () => {
    expect(await slowRule(admin, 'sprockets/open_to_admins')).toBeNull()
})
