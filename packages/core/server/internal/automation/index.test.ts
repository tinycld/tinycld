import { startServer } from '@ferrobase/client/testing'
import { rows, type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const catalogOf = ({ connection }: SignedInClient) =>
    connection.call('core.automationCatalog', null) as Promise<CatalogResponse>

const text = (key: string, label: string) => ({ key, label, type: 'text' })
const param = (key: string, label: string, marks = {}) => ({
    key,
    label,
    field: text(key, label),
    template: true,
    required: false,
    ...marks,
})

describe('core.automationCatalog', () => {
    test('has the triggers of core', async () => {
        const { triggers } = await catalogOf(await clients.signIn('member'))
        expect(triggers).toEqual([
            {
                ref: 'core:form-submitted',
                pkg: 'core',
                label: 'A web form is sent',
                collection: 'core/form_submissions',
                orgOnly: true,
                fields: [{ key: 'created', label: 'Sent at', type: 'date' }],
            },
            {
                ref: 'core:manual',
                pkg: 'core',
                label: 'Run manually',
                synthetic: 'manual',
                fields: [],
            },
            {
                ref: 'core:mentioned-in-comment',
                pkg: 'core',
                label: "I'm mentioned in a comment",
                collection: 'core/comment_mentions',
                fields: [text('target_collection', 'Comment type'), text('target_id', 'Record')],
            },
            {
                ref: 'core:schedule',
                pkg: 'core',
                label: 'On a schedule',
                synthetic: 'schedule',
                fields: [],
            },
            {
                ref: 'core:user-added',
                pkg: 'core',
                label: 'A user joins',
                collection: 'users',
                orgOnly: true,
                fields: [
                    text('name', 'Name'),
                    text('username', 'Username'),
                    text('email', 'Email'),
                    {
                        key: 'role',
                        label: 'Role',
                        type: 'select',
                        options: ['owner', 'admin', 'member', 'guest'],
                    },
                ],
            },
        ])
    })

    test('has the actions of core with their params', async () => {
        const { actions } = await catalogOf(await clients.signIn('member'))
        const native = { pkg: 'core', kind: 'native', available: true }
        const label = {
            key: 'label',
            label: 'Label',
            type: 'relation',
            relationTarget: 'core/labels',
            displayField: 'name',
        }
        expect(actions).toEqual([
            {
                ref: 'core:apply-label',
                pkg: 'core',
                label: 'Apply label',
                kind: 'record-op',
                collection: 'core/label_assignments',
                opType: 'create',
                available: true,
                params: [
                    { key: 'label', label: 'Label', field: label, template: false, required: true },
                ],
            },
            {
                ...native,
                ref: 'core:notify',
                label: 'Send me a notification',
                params: [
                    param('title', 'Title', { required: true }),
                    param('body', 'Body'),
                    param('url', 'Link (optional)'),
                ],
            },
            {
                ...native,
                ref: 'core:post-webhook',
                label: 'Post to a webhook',
                params: [
                    param('url', 'URL', { required: true }),
                    param('secret', 'Signing secret (optional)', { secret: true, template: false }),
                ],
            },
            {
                ...native,
                ref: 'core:send-email',
                label: 'Send an email',
                params: [
                    param('to', 'To', { required: true }),
                    param('subject', 'Subject'),
                    param('body', 'Body'),
                ],
            },
        ])
    })

    test('each role but guest gets the same catalog', async () => {
        const catalog = await catalogOf(await clients.signIn('member'))
        for (const role of ['owner', 'admin'] as const) {
            expect(await catalogOf(await clients.signIn(role)), role).toEqual(catalog)
        }
        await expect(catalogOf(await clients.signIn('guest'))).rejects.toMatchObject({
            code: 'rejected',
            reason: 'forbidden',
        })
    })
})

const SCHEMA = `
import { and, collection, defineSchema, text } from '@ferrobase/client/schema'
export default defineSchema({ notes: collection({ fields: { title: text() }, rules: { read: () => and() } }) })
`
const SERVER = `
import { hooks } from 'ferrobase:server'
const note = (db, title) => db.create('widgets/notes', { title })
hooks.before('users', 'create', ({ record, db }) => note(db, 'before ' + record.id))
hooks.beforeCommit('users', async ({ changes, db }) => {
    for (const { id } of changes) await note(db, 'beforeCommit ' + id)
})
hooks.after('users', 'create', ({ record, db }) => note(db, 'after ' + record.id))
`

// So `engine.ts` binds `after` hooks for `users`. When this fails because `beforeCommit` runs too, the registry can bind
// the sure hook for `users` as for each other collection.
test('the sign-in system makes a user with only the after hook', async () => {
    const app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    onTestFinished(() => app.remove())
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    const scratch = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    onTestFinished(() => scratch.stop())
    const users = testClients(scratch)
    onTestFinished(() => users.close())
    const user = await users.signIn('member')
    await scratch.hooks.settled()
    const titles = (await rows(user, 'widgets/notes')).map(({ title }) => title)
    expect(titles.filter(title => String(title).endsWith(user.id))).toEqual([`after ${user.id}`])
})
