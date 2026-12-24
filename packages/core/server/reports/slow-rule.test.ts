// The check reads the compiled rule. Here the plans of a real server prove that it is right for each form of a rule.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import schema from '@tinycld/core/server/internal/reports/testing/rule-forms'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { slowRuleOf } from '@tinycld/core/server/reports/slow-rule'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = new URL('../internal/reports/testing/rule-forms.ts', import.meta.url)

const SERVER = `
import { routes } from 'ferrobase:server'

routes.get('/plan/:collection', async (request, ctx) => {
    const table = 'widgets/' + ctx.params.collection
    const plan = await ctx.db.read(read =>
        read.explain(read.sql\`SELECT count(*) FROM \${read.table(table)}\`))
    return Response.json(plan.some(step => step.detail.includes('CORRELATED')))
})
routes.post('/grants', async (request, ctx) => {
    const { db } = ctx.admin
    const user = ctx.user.id
    const team = await db.create('widgets/teams', { company: 'c0', branch: 'b0' })
    await db.create('widgets/team_members', { team: team.id, user, branch: 'b0' })
    await db.create('widgets/grants', { user, company: 'c0', branch: 'b0', year: 2025, rate: 1.5 })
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
    for (const user of [member, admin]) {
        const answer = await user.fetch('/api/widgets/grants', { method: 'POST' })
        expect(answer.status).toBe(204)
    }
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

/** True when the plan of the server has a subquery for each row. */
async function isSlowFor(user: SignedIn, collection: string) {
    const answer = await user.fetch(`/api/widgets/plan/${collection}`)
    expect(answer.status).toBe(200)
    return answer.json()
}

test('the check and the plans agree on each slow rule', async () => {
    expect(slow).toHaveLength(10)
    for (const name of slow) {
        expect(slowRuleOf(schema, name), name).toContain(name)
        const plans = [await isSlowFor(member, name), await isSlowFor(admin, name)]
        expect(plans, name).toContain(true)
    }
})

test('the check and the plans agree on each fast rule', async () => {
    expect(fast).toHaveLength(8)
    for (const name of fast) {
        expect(slowRuleOf(schema, name), name).toBeNull()
        const plans = [await isSlowFor(member, name), await isSlowFor(admin, name)]
        expect(plans, name).toEqual([false, false])
    }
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
