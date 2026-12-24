import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { settleJobs, startWithJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

/** The limit of the time in the copy of the app, so that a part can use all of it before Ferrobase ends the hook. */
const TIME = 1_000

const TEXTS = {
    own: 'The server needed too much time to hand over all that you own. Try again. If it fails again, first delete some of your rules of the organization in Settings → Rules → Organization or some of your reports, or ask an admin to do it.',
    other: 'The server needed too much time to hand over all that this person owns. Try again. If it fails again, first delete some of the rules of the organization that run as this person in Settings → Rules → Organization, or some of the reports of this person.',
}

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

/** Changes a file of core in the copy of the app. */
function change(path: string, changes: readonly (readonly [string, string])[]) {
    const file = join(app.dir, 'packages/core/server/internal/offboard', path)
    let text = readFileSync(file, 'utf8')
    for (const [from, to] of changes) {
        expect(text.split(from), from).toHaveLength(2)
        text = text.replace(from, () => to)
    }
    writeFileSync(file, text)
}

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    change('deadline.ts', [['const TIME = 3_500\n', `const TIME = ${TIME}\n`]])
    // Two slow parts of core, one on each side of the rules
    const rules = '    const counts = await offboardRules('
    const notifications = '    await offboardNotifications('
    const use = `const use = (ms: unknown = 0) => {
    const end = Date.now() + Number(ms)
    while (Date.now() < end);
}
`
    const start = '// The one `hooks.offboard`'
    change('index.ts', [
        ['hooks.offboard(async ({ user,', 'hooks.offboard(async ({ options, user,'],
        [rules, `    use(options.before)\n${rules}`],
        [notifications, `    use(options.after)\n${notifications}`],
        [start, `${use}${start}`],
    ])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

interface Removal {
    to?: SignedInClient
    isDryRun?: boolean
    /** The time in ms that the two slow parts use. */
    options?: { before?: number; after?: number }
}

async function remove(by: SignedInClient, path: string, { to, isDryRun, options = {} }: Removal) {
    const query = new URLSearchParams({
        ...(to && { transferTo: to.id }),
        ...(isDryRun && { dryRun: 'true' }),
    })
    const answer = await by.fetch(`/api/auth/${path}?${query}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ options }),
    })
    return { status: answer.status, body: await answer.json() }
}

async function makeLeaver() {
    const leaver = await clients.signIn('admin')
    const user = leaver.id
    await insert(boss, 'core/org_pkg_access', { id: newId(), user, pkg: 'x', access: 'readonly' })
    for (const scope of ['personal', 'org']) {
        await insert(leaver, 'core/rules', {
            id: newId(),
            name: 'r',
            scope,
            owner: user,
            trigger_ref: 'core:manual',
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'x' } }],
        })
    }
    return leaver
}

/** With `_version`, so a write that did not go back shows. */
async function stateOf(leaver: SignedInClient) {
    const own = (found: Row[], field: string) => found.filter(row => row[field] === leaver.id)
    return {
        rules: own(await rows(leaver, 'core/rules'), 'owner'),
        access: own(await rows(boss, 'core/org_pkg_access'), 'user'),
        account: own(await rows(boss, 'users'), 'id'),
    }
}

const refused = (message: string) => ({
    status: 409,
    body: {
        error: {
            code: 'offboard_refused',
            detail: { package: 'core', reason: 'too_much_work', message },
        },
    },
})

test.each([
    ['before the rules', { before: TIME }],
    ['after the rules', { after: TIME }],
    ['in two parts together', { before: TIME / 2, after: TIME / 2 }],
])('all parts have one limit of time, and the refusal takes all back: %s', async (_when, options) => {
    const leaver = await makeLeaver()
    const to = await clients.signIn('admin')
    const before = await stateOf(leaver)
    expect(before).toMatchObject({ rules: [{}, {}], access: [{}], account: [{}] })
    const path = `admin/users/${leaver.id}`
    const ofOther = refused(TEXTS.other)
    expect(await remove(boss, path, { to, options, isDryRun: true })).toMatchObject(ofOther)
    expect(await remove(boss, path, { to, options })).toMatchObject(ofOther)
    expect(await remove(leaver, 'me', { options })).toMatchObject(refused(TEXTS.own))
    await settleJobs(server)
    expect(await stateOf(leaver)).toEqual(before)

    // The next delete has all the time again
    leaver.connection.close()
    expect(await remove(boss, path, { to })).toMatchObject({
        status: 200,
        body: { packages: { core: { orgRulesMoved: 1, personalRulesStopped: 1 } } },
    })
})
