// A package gives a source of reports, and core sees it: on a real server, because each package has its own objects there.
import { newId } from '@ferrobase/client'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { denied, insert, rows, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, or, text } from '@ferrobase/client/schema'
// The form of the recipe "A read rule that keeps the indexes": only a hook sets the scope
const ordersWith = scope => collection({
    fields: { company: text(), scope },
    fieldRules: { scope: { write: () => or() } },
    rules: { read: () => and(), create: () => and() },
})
export default defineSchema({
    teams: collection({ fields: { name: text() }, rules: { read: () => and() } }),
    orders: ordersWith(text({ required: true, default: '' })),
    strict_orders: ordersWith(text({ required: true })),
})
`

const SERVER = `
import { hooks, reject, routes } from 'ferrobase:server'
import { provideReportSource, provideShippedReport } from '@tinycld/core/server/reports/registry'

const reads = { collection: 'widgets/teams' }
const fields = [{ key: 'title', label: 'Title', type: 'text', column: 'name' }]
provideReportSource({ routes }, { key: 'widgets.teams', label: 'Teams', reads, fields, links: [] })
provideReportSource({ routes }, { key: 'widgets.broken', label: '', reads, fields, links: [] })
provideReportSource({ routes }, { key: 'widgets.bare', label: 'Bare' })
// The key of another package does not stop the start of the server
provideReportSource({ routes }, { key: 'yaks.broken', label: '', reads, fields, links: [] })
provideShippedReport({
    key: 'widgets.all_teams',
    title: 'All teams',
    spec: { version: 4, source: 'widgets.teams' },
    revision: 1,
})
const setScope = ({ record }) => {
    if (!record.company) throw reject('no_company', 'An order needs a company')
    record.scope = record.company + ':1'
}
hooks.before('widgets/orders', 'create', setScope)
hooks.before('widgets/strict_orders', 'create', setScope)
`

let app: ScratchApp
let server: TestServer
let ann: SignedIn
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    ann = await server.signIn()
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

test('a person sees only the sources of the packages that this person can open', async () => {
    const [owner, member, guest] = [
        await clients.signIn('owner'),
        await clients.signIn('member'),
        await clients.signIn('guest'),
    ]
    const keysOf = async ({ fetch }: typeof member) => {
        const { sources } = await (await fetch('/api/core/reports/sources')).json()
        return sources.map(({ key }: { key: string }) => key)
    }
    expect(await keysOf(member)).toEqual(['widgets.teams'])
    expect(await keysOf(guest)).toEqual([])
    const setAccess = (user: string, access: string) =>
        insert(owner, 'core/org_pkg_access', { id: newId(), user, pkg: 'widgets', access })
    await setAccess(member.id, 'none')
    await setAccess(guest.id, 'readonly')
    expect(await keysOf(member)).toEqual([])
    expect(await keysOf(guest)).toEqual(['widgets.teams'])
})

test('core lists the source of the package, and leaves out each one with an error', async () => {
    const answer = await ann.fetch('/api/core/reports/sources')
    expect(answer.status).toBe(200)
    const { sources } = await answer.json()
    expect(sources).toMatchObject([
        { key: 'widgets.teams', fields: [{ key: 'id' }, { key: 'title', type: 'text' }] },
    ])
    expect(JSON.stringify(sources)).not.toContain('widgets/teams')
})

// The export comes later: until then its address answers 501
test.each([
    ['run', 400],
    ['param-options', 400],
    ['export', 501],
])('the package has the address %s', async (name, status) => {
    const path = `/api/widgets/reports/${name}`
    expect((await ann.fetch(path, { method: 'POST', body: '{}' })).status).toBe(status)
    expect((await server.fetch(path, { method: 'POST', body: '{}' })).status).toBe(401)
})

test('only a signed-in person reads the list', async () => {
    expect((await server.fetch('/api/core/reports/sources')).status).toBe(401)
})

// The recipe "A read rule that keeps the indexes" in CONVERSION.md names both facts
test('a client creates a row with a required field that a hook sets only when the field has a default', async () => {
    const member = await clients.signIn('member')
    const add = (collection: string, row: Record<string, string>) =>
        insert(member, collection, { id: newId(), ...row })
    await add('widgets/orders', { company: 'c1' })
    expect(await rows(member, 'widgets/orders')).toMatchObject([{ company: 'c1', scope: 'c1:1' }])
    const other = add('widgets/orders', { company: 'c1', scope: 'c2:1' })
    await expect(other).rejects.toMatchObject(denied)
    await expect(add('widgets/orders', {})).rejects.toThrow('An order needs a company')
    // The server looks for the field before the hook runs
    const missing = add('widgets/strict_orders', { company: 'c1' })
    await expect(missing).rejects.toThrow('field "scope" is missing')
})
