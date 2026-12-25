// How core reads the collections of a package that it does not know. A package is no peer of core, so the `db` of core
// cannot name them. The recipe is a binder: the package gives its own `routes`, and code of core registers the route.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { settleJobs, startWithJobs, untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const schemaOf = (collection: string) => `
import { and, collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    ${collection}: collection({
        fields: { name: text(), owner: relation('users', { onDelete: 'cascade' }) },
        indexes: [{ fields: ['owner'] }],
        rules: { read: row => eq(row.owner, user.id), create: () => and() },
    }),
})
`

// Pure, so core and the packages share one instance of it
const BINDER = `
export const given = []
export const kept = {}

export const attempt = async run => {
    try {
        return { rows: await run() }
    } catch (error) {
        return { code: error.code ?? null }
    }
}

export const namesOf = (db, collection, field = 'name') => attempt(() => db.read(read =>
    read.all(read.sql\`SELECT \${read.field(collection, field)} AS name
        FROM \${read.table(collection)} ORDER BY 1\`)))

export const provideNames = ({ routes, db }, collection) => {
    given.push({ db, collection })
    routes.get('/names', async (request, ctx) => Response.json({
        own: await namesOf(ctx.db, collection),
        gears: await namesOf(ctx.db, 'widgets/gears'),
        reports: await namesOf(ctx.db, 'core/reports', 'title'),
    }))
}
`

const CORE = `
import { jobs, kv, routes } from 'ferrobase:server'
import { given, kept, namesOf } from '@tinycld/core/server/names'

routes.get('/names', async (request, ctx) => {
    const [{ db, collection }] = given
    return Response.json({
        ofCore: await namesOf(ctx.db, collection),
        ofPackage: await namesOf(db.as(ctx.user), collection),
        kept: await namesOf(kept.db, collection),
    })
})
jobs.define('names', async ({ payload }) => {
    const [{ db, collection }] = given
    await kv.set('names', await namesOf(db.as(payload.user), collection))
})
routes.post('/names-job', async (request, ctx) => {
    await jobs.enqueue('names', { user: ctx.user })
    return new Response(null, { status: 204 })
})
routes.get('/names-job', async () => Response.json(await kv.get('names')))
`

const serverOf = (address: string) => `
import { db, routes } from 'ferrobase:server'
import { kept, provideNames } from '@tinycld/core/server/names'

provideNames({ routes, db }, '${address}')
routes.post('/names', async (request, ctx) => {
    await ctx.db.create('${address}', { name: await request.text(), owner: ctx.user.id })
    return new Response(null, { status: 204 })
})
routes.post('/reports', async (request, ctx) => {
    const spec = { source: 'widgets.gears' }
    await ctx.db.create('core/reports', { title: await request.text(), owner: ctx.user.id, spec })
    return new Response(null, { status: 204 })
})
routes.post('/keep', async (request, ctx) => {
    kept.db = ctx.db
    return new Response(null, { status: 204 })
})
`

const SPROCKETS_MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'sprockets',
    version: '1.0.0',
    description: 'Sprockets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', widgets: '>=1.0.0 <2' },
})
`

let app: ScratchApp
let server: TestServer
let ann: SignedIn
let bob: SignedIn

beforeAll(async () => {
    app = makeScratchApp({
        'schema.ts': schemaOf('gears'),
        'server/index.ts': serverOf('widgets/gears'),
    })
    const files = {
        'sprockets/manifest.ts': SPROCKETS_MANIFEST,
        'sprockets/schema.ts': schemaOf('cogs'),
        'sprockets/server/index.ts': serverOf('sprockets/cogs'),
        'core/server/names.ts': BINDER,
        'core/server/internal/names.ts': CORE,
    }
    for (const [path, text] of Object.entries(files)) {
        const file = join(app.dir, 'packages', path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './internal/names'\n`)
    addPage(app)
    for (const name of ['widgets', 'sprockets']) {
        app.run(['migrate', 'generate', '--package', name, '--name', 'init'])
    }
    // For the test of a kept `db`
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '1')
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    ann = await server.signIn()
    bob = await server.signIn()
    await post(ann, '/api/widgets/names', 'gear of ann')
    await post(ann, '/api/sprockets/names', 'cog of ann')
    await post(ann, '/api/widgets/reports', 'report of ann')
})

afterAll(async () => {
    vi.unstubAllEnvs()
    await server?.stop()
    app?.remove()
})

async function post(user: SignedIn, path: string, body = '') {
    const { status } = await user.fetch(path, { method: 'POST', body })
    expect(status).toBe(204)
}

const read = async (user: SignedIn, path: string) => (await user.fetch(path)).json()

const rows = (...names: string[]) => ({ rows: names.map(name => ({ name })) })

describe('core reads the collection of a package', () => {
    test('a route that core registers with the `routes` of the package has the rules of its caller', async () => {
        expect(await read(ann, '/api/widgets/names')).toEqual({
            own: rows('gear of ann'),
            gears: rows('gear of ann'),
            reports: rows('report of ann'),
        })
        const nothing = { own: rows(), gears: rows(), reports: rows() }
        expect(await read(bob, '/api/widgets/names')).toEqual(nothing)
    })

    test('a second package has its own address, and reads the collection of its peer', async () => {
        expect(await read(ann, '/api/sprockets/names')).toEqual({
            own: rows('cog of ann'),
            gears: rows('gear of ann'),
            reports: rows('report of ann'),
        })
    })

    test('a route of core reads no collection of the package', async () => {
        expect(await read(ann, '/api/core/names')).toMatchObject({
            ofCore: { code: 'collection_not_a_peer' },
            ofPackage: { code: 'unavailable_here' },
        })
    })

    test('a job of core reads it with the `db` of the package, as a user', async () => {
        for (const [user, answer] of [
            [ann, rows('gear of ann')],
            [bob, rows()],
        ] as const) {
            await post(user, '/api/core/names-job')
            await settleJobs(server)
            expect(await read(user, '/api/core/names-job')).toEqual(answer)
        }
    })

    test('a `ctx.db` that was kept after its call refuses each other user', async () => {
        const leaked: unknown[] = []
        // A call can get a runtime that did not keep it, so each try keeps it again
        await untilPasses(async () => {
            await post(ann, '/api/widgets/keep')
            const { kept } = await read(bob, '/api/core/names')
            if (kept.rows) leaked.push(kept.rows)
            expect(kept).toEqual({ code: 'unavailable_here' })
        })
        expect(leaked).toEqual([])
    })
})
