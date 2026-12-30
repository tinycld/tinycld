import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { isDemoUser } from '@tinycld/core/server/demo'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

const EMAILS = { demo: 'demo@example.test', guest: 'guest@example.test' }

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    await ctx.users.create({ email: '${EMAILS.demo}', role: 'guest', demo: true })
    await ctx.users.create({ email: '${EMAILS.guest}', role: 'guest', password: 'seed-password-1' })
})
`
const SERVER = `
import { rpc } from 'ferrobase:server'
import { isDemoUser } from '@tinycld/core/server/demo'
rpc.define('widgets.isDemo', async ({ email, id }, { admin }) => {
    const [user] = email ? await admin.db.find('users', { where: { email: { _eq: email } }, limit: 1 }) : [{ id }]
    return isDemoUser(admin.db, user.id)
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({ 'seed.ts': SEED, 'server/index.ts': SERVER })
    addPage(app)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

test('only a user with the mark of Ferrobase is a demo user', async () => {
    const { connection, id } = await clients.signIn('member')
    const isDemo = (args: { email?: string; id?: string }) =>
        connection.call('widgets.isDemo', args)
    expect(await isDemo({ email: EMAILS.demo })).toBe(true)
    expect(await isDemo({ email: EMAILS.guest })).toBe(false)
    expect(await isDemo({ id })).toBe(false)
    expect(await isDemo({ id: newId() })).toBe(false)
})

test('a db that may not see the mark is an error, and not a "no"', async () => {
    await expect(isDemoUser({ get: async () => ({}) }, newId())).rejects.toThrow('demo_package')
})
