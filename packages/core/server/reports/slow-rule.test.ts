// The check reads the compiled rule. Here the plans of a real server prove that it is right for each form of a rule.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import schema from '@tinycld/core/server/internal/reports/testing/rule-forms'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { slowRuleOf } from '@tinycld/core/server/reports/slow-rule'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = new URL('../internal/reports/testing/rule-forms.ts', import.meta.url)

const SERVER = `
import { routes } from 'ferrobase:server'

routes.get('/plan/:collection', async (request, ctx) => {
    const { collection } = ctx.params
    const table = collection === 'audit' ? collection : 'widgets/' + collection
    const plan = await ctx.db.read(read =>
        read.explain(read.sql\`SELECT count(*) FROM \${read.table(table)}\`))
    return Response.json(plan.map(step => step.detail))
})
routes.post('/grants/:count', async (request, ctx) => {
    const { db } = ctx.admin
    const user = ctx.user.id
    const team = await db.create('widgets/teams', { company: 'c0', branch: 'b0' })
    await db.create('widgets/team_members', { team: team.id, user, branch: 'b0' })
    await db.batch(Array.from({ length: Number(ctx.params.count) }, (_, i) => ({
        create: 'widgets/grants',
        record: { user, company: 'c' + i, branch: 'b' + i, year: 2000 + i, rate: i + 0.5 },
    })))
    return new Response(null, { status: 204 })
})
`

const collections = Object.keys(schema.compiled.collections)
const slow = collections.filter(name => name.startsWith('slow_'))
const fast = collections.filter(name => name.startsWith('fast_'))

let app: ScratchApp
let server: TestServer
let none: SignedIn
let member: SignedIn
let admin: SignedIn

beforeAll(async () => {
    app = makeScratchApp({
        'schema.ts': readFileSync(fileURLToPath(SCHEMA), 'utf8'),
        'server/index.ts': SERVER,
    })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    none = await server.signIn({ role: 'member' })
    member = await server.signIn({ role: 'member' })
    admin = await server.signIn({ role: 'admin' })
    // The server lists 64 grants in the statement, and reads a longer list from JSON
    for (const [user, count] of [
        [member, 65],
        [admin, 1],
    ] as const) {
        const answer = await user.fetch(`/api/widgets/grants/${count}`, { method: 'POST' })
        expect(answer.status).toBe(204)
    }
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function planFor(user: SignedIn, collection: string): Promise<string> {
    const answer = await user.fetch(`/api/widgets/plan/${collection}`)
    expect(answer.status).toBe(200)
    return (await answer.json()).join('\n')
}

/** True when the plan of the server has a subquery for each row. */
const isSlowFor = async (user: SignedIn, collection: string) =>
    (await planFor(user, collection)).includes('CORRELATED')

test('the check and the plans agree on each slow rule', async () => {
    expect(slow).toHaveLength(9)
    for (const name of slow) {
        expect(slowRuleOf(schema, name), name).toContain(name)
        const plans = [await isSlowFor(member, name), await isSlowFor(admin, name)]
        expect(plans, name).toContain(true)
    }
})

test('the check and the plans agree on each fast rule', async () => {
    expect(fast).toHaveLength(13)
    for (const name of fast) {
        expect(slowRuleOf(schema, name), name).toBeNull()
        const plans = [await isSlowFor(member, name), await isSlowFor(admin, name)]
        expect(plans, name).toEqual([false, false])
    }
})

test('a fast rule stays fast for a short and for a long list of grants', async () => {
    for (const name of ['fast_one_field', 'fast_two_fields']) {
        expect(await planFor(admin, name), name).not.toContain('json_each')
        expect(await planFor(member, name), name).toContain('json_each')
        expect(await isSlowFor(member, name), name).toBe(false)
    }
})

test('the rule of the built-in audit collection is slow', async () => {
    // This app registers no collection for the audit, so only the barrier shows, and not a subquery for each row
    expect(await planFor(member, 'fast_one_field')).not.toContain('CO-ROUTINE')
    expect(await planFor(member, 'audit')).toMatch(/CO-ROUTINE.*\nSCAN r$/m)
    expect(slowRuleOf(ferrobaseSchema, 'audit')).toContain('"audit"')
})

test('a plan hides a slow rule from some readers, so the check does not use a plan', async () => {
    expect(await isSlowFor(none, 'slow_after_a_grant')).toBe(false)
    expect(await isSlowFor(member, 'slow_after_a_grant')).toBe(true)
    expect(await isSlowFor(member, 'slow_for_admins')).toBe(false)
    expect(await isSlowFor(admin, 'slow_for_members')).toBe(false)
})

test('an unknown collection is an error, not a pass', () => {
    expect(() => slowRuleOf(schema, 'lines')).toThrow('lines')
})
