import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Whether a write changes what a rule does depends on the stored form of the actions, and not on the form that was sent.
// `rules-guard.ts` compares them one time for all its steps.

// No client reads a secret, and no action of core has no param that it needs
const PROBE = `
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

provideAutomation(
    'gadgets',
    { triggers: [], actions: [{ id: 'note', label: 'Note', kind: 'native' }] },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {},
        actions: { note: { run: async () => {} } },
    }
)
rpc.define('core.probeSame', async ({ op, id, set }, ctx) => {
    const { db } = ctx.admin
    if (op === 'update') return void (await db.update('core/rules', id, set))
    const found = await db.find('core/rule_secrets', { where: { rule: { _eq: id } } })
    return found.map(row => ({ id: row.id, version: row._version, uid: row.action_uid, value: row.value }))
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let author: SignedInClient
let other: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const code = join(app.dir, 'packages/core/server')
    const entry = join(code, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(code, 'probe.ts'), PROBE)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    author = await clients.signIn('admin')
    other = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const probe = (args: object) => author.connection.call('core.probeSame', args) as Promise<unknown>

const NOTE = { uid: 'n', ref: 'gadgets:note', params: {} }
const post = (secret: string) => ({
    uid: 'p',
    ref: 'core:post-webhook',
    params: { url: 'https://example.org', secret },
})
const STORED = [NOTE, post(SAVED_SECRET)]
const { params: _none, ...WITH_NO_PARAMS } = NOTE

async function make() {
    const id = newId()
    await insert(author, 'core/rules', {
        id,
        name: 'r',
        scope: 'org',
        owner: author.id,
        trigger_ref: 'core:manual',
        actions: [NOTE, post('s3cret')],
    })
    return id
}

async function stateOf(id: string) {
    const [rule] = (await rows(author, 'core/rules')).filter(row => row.id === id)
    return {
        owner: rule?.owner,
        actions: rule?.actions,
        secrets: await probe({ op: 'secrets', id }),
    }
}

const SAME: [string, Row[]][] = [
    ['the stored form', STORED],
    ['an action with no `params`', [WITH_NO_PARAMS, post(SAVED_SECRET)]],
    ['a key that no schema has', [NOTE, { ...post(SAVED_SECRET), extra: 1 }]],
    ['both', [{ ...WITH_NO_PARAMS, extra: 1 }, post(SAVED_SECRET)]],
    ['the keys in another order', [{ params: {}, ref: NOTE.ref, uid: 'n' }, post(SAVED_SECRET)]],
]

test.each(SAME)('no change: %s gives no new owner and no new secret', async (_what, actions) => {
    const id = await make()
    const before = await stateOf(id)
    expect(before).toMatchObject({
        owner: author.id,
        actions: STORED,
        secrets: [{ uid: 'p', value: 's3cret' }],
    })
    await update(other, 'core/rules', id, { actions })
    expect(await stateOf(id)).toEqual(before)
    await probe({ op: 'update', id, set: { actions } })
    expect(await stateOf(id)).toEqual(before)
})

// An update in place of a create and a delete: half the writes in the most expensive save
test('an action with another uid takes the row of the action that goes, with only its own secret', async () => {
    const id = await make()
    const [before] = (await stateOf(id)).secrets as Row[]
    await update(author, 'core/rules', id, { actions: [NOTE, { ...post('new'), uid: 'q' }] })
    const { secrets } = await stateOf(id)
    expect(secrets).toEqual([{ id: before?.id, version: 2, uid: 'q', value: 'new' }])
})

test('two uids that change places keep one row each, and the rows of another rule stay', async () => {
    const at = (uid: string, secret: string) => ({ ...post(secret), uid })
    const id = await make()
    const otherRule = await make()
    const save = (...actions: Row[]) => update(author, 'core/rules', id, { actions })
    const secrets = async () =>
        ((await stateOf(id)).secrets as Row[]).map(({ uid, value }) => [uid, value]).sort()
    const before = await stateOf(otherRule)
    await save(at('p', 'one'), at('q', 'two'))
    // The secret goes with its uid, and not with the place in the list
    await save(at('q', SAVED_SECRET), at('p', SAVED_SECRET))
    expect(await secrets()).toEqual([
        ['p', 'one'],
        ['q', 'two'],
    ])
    await save(at('q', 'one'), at('p', 'two'))
    expect(await secrets()).toEqual([
        ['p', 'two'],
        ['q', 'one'],
    ])
    // Both rows go to other uids, and then back, in one save each
    await save(at('r', 'three'), at('s', 'four'))
    await save(at('q', 'five'), at('p', 'six'))
    expect(await secrets()).toEqual([
        ['p', 'six'],
        ['q', 'five'],
    ])
    // One action gives its secret up in the same save in which another one gets its first
    await save({ ...NOTE, uid: 'p' }, at('q', SAVED_SECRET), at('t', 'seven'))
    expect(await secrets()).toEqual([
        ['q', 'five'],
        ['t', 'seven'],
    ])
    await save(at('p', 'eight'), { ...NOTE, uid: 't' }, at('q', SAVED_SECRET))
    expect(await secrets()).toEqual([
        ['p', 'eight'],
        ['q', 'five'],
    ])
    expect(await stateOf(otherRule)).toEqual(before)
})

test('the mark in an action with another uid does not take the secret of the action that goes', async () => {
    const id = await make()
    const before = await stateOf(id)
    const actions = [NOTE, { ...post(SAVED_SECRET), uid: 'q' }]
    await expect(update(author, 'core/rules', id, { actions })).rejects.toMatchObject({
        reason: 'secret_missing',
    })
    expect(await stateOf(id)).toEqual(before)
})

test.each<[string, Row[], Row[], object[]]>([
    [
        'a new secret with no `params` in the other action',
        [WITH_NO_PARAMS, post('new')],
        STORED,
        [{ uid: 'p', value: 'new' }],
    ],
    // The person knows the secret, so the text is new, also when it is the stored one
    ['the text of the secret', [NOTE, post('s3cret')], STORED, [{ uid: 'p', value: 's3cret' }]],
    ['one action less', [WITH_NO_PARAMS], [NOTE], []],
])('a change: %s gives a new owner, and the row has no secret', async (_what, actions, stored, secrets) => {
    const id = await make()
    await update(other, 'core/rules', id, { actions })
    expect(await stateOf(id)).toMatchObject({ owner: other.id, actions: stored, secrets })
})
