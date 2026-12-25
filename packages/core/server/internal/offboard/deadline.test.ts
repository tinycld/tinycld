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

/** The limit of the product, in ms. */
const TIME = 3_500

const OTHER =
    'The server needed too much time to hand over all that this person owns. Try again. If it fails again, first delete some of the rules of the organization that run as this person in Settings → Rules → Organization'
const TEXTS = {
    own: (remover: string) =>
        `The server needed too much time to hand over all that you own. Try again. If it fails again, first delete some of your rules of the organization in Settings → Rules → Organization, or ask ${remover} to remove your account and to give your work to another person.`,
    withHeir: `${OTHER}.`,
    noHeir: `${OTHER}, and some of the published reports of this person. When there are many reports, it also helps to choose a person who gets the work.`,
}

/** So many rules or reports of one person use about half of the time and a little more. */
const MANY = 20
// The time of this clock moves only when a slow part moves it, so a busy machine changes nothing. The clock is only in the
// copy of the app: the product has no clock that somebody can set, and `deadline.ts` reads `Date.now()` there. A hook and
// the hooks of its writes run in one runtime, so they share the state of this module.
//
// Each write of an offboard takes a fixed time, as on a slow server. The mark `reassign` runs no such hook
const CLOCK = `
import { hooks } from 'ferrobase:server'

let time = 0
export const now = () => time
export const pass = (ms = 0) => {
    time += ms
}

for (const collection of ['core/rules', 'core/reports']) {
    hooks.before(collection, 'update', ({ origin }) => {
        if (origin === 'hook') pass(${(TIME / 2 / MANY) * 1.1})
    })
}
`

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
    writeFileSync(join(app.dir, 'packages/core/server/internal/offboard/clock.ts'), CLOCK)
    const importReject = "import { type OffboardContext, reject } from 'ferrobase:server'\n"
    const importClock = "from '@tinycld/core/server/internal/offboard/clock'\n"
    change('deadline.ts', [
        [importReject, `${importReject}import { now } ${importClock}`],
        ['const end = Date.now() + TIME\n', 'const end = now() + TIME\n'],
        ['end - Date.now())', 'end - now())'],
    ])
    // Three slow parts of core, between those that are there
    const checks = '    const writeRules = await offboardRules('
    const reports = '    const reports = await writeReports('
    const notifications = '    await offboardNotifications('
    const start = '// In the phase `before`'
    change('index.ts', [
        [start, `import { pass } ${importClock}\n${start}`],
        ['hooks.offboard(async ({ user,', 'hooks.offboard(async ({ options, user,'],
        [checks, `    pass(options.first)\n${checks}`],
        [reports, `    pass(options.before)\n${reports}`],
        [notifications, `    pass(options.after)\n${notifications}`],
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
    /** The time in ms that the slow parts use: before the checks, before the writes of the reports and after them. */
    options?: { first?: number; before?: number; after?: number }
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
    for (const scope of ['personal', 'org']) await makeRule(leaver, scope)
    return leaver
}

const makeRule = (owner: SignedInClient, scope: string) =>
    insert(owner, 'core/rules', {
        id: newId(),
        name: 'r',
        scope,
        owner: owner.id,
        trigger_ref: 'core:manual',
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'x' } }],
    })

async function makeManyRules(owner: SignedInClient) {
    for (let count = 0; count < MANY; count++) await makeRule(owner, 'org')
}

async function makeManyReports(owner: SignedInClient) {
    for (let count = 0; count < MANY; count++) {
        const report = { title: 'r', spec: { source: 'widgets.orders' }, published: true }
        await insert(owner, 'core/reports', { id: newId(), owner: owner.id, ...report })
    }
}

/** With `_version`, so a write that did not go back shows. */
async function stateOf(leaver: SignedInClient) {
    const own = (found: Row[], field: string) => found.filter(row => row[field] === leaver.id)
    return {
        rules: own(await rows(leaver, 'core/rules'), 'owner'),
        reports: own(await rows(leaver, 'core/reports'), 'owner'),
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

test('many rules and many reports of one person use the same time', async () => {
    const [ofRules, ofReports, ofBoth, to] = [
        await clients.signIn('admin'),
        await clients.signIn('admin'),
        await clients.signIn('admin'),
        await clients.signIn('admin'),
    ]
    for (const person of [ofRules, ofBoth]) await makeManyRules(person)
    for (const person of [ofReports, ofBoth]) await makeManyReports(person)
    const pathOf = ({ id }: SignedInClient) => `admin/users/${id}`
    // Each of the two alone is in time
    expect(await remove(boss, pathOf(ofRules), { isDryRun: true })).toMatchObject({
        status: 200,
        body: { packages: { core: { orgRulesOff: MANY, reportsMoved: 0 } } },
    })
    expect(await remove(boss, pathOf(ofReports), { isDryRun: true })).toMatchObject({
        status: 200,
        body: { packages: { core: { orgRulesOff: 0, reportsMoved: MANY } } },
    })

    const before = await stateOf(ofBoth)
    expect(before.rules).toHaveLength(MANY)
    expect(before.reports).toHaveLength(MANY)
    for (const isDryRun of [true, false]) {
        const answer = await remove(boss, pathOf(ofBoth), { isDryRun })
        expect(answer).toMatchObject(refused(TEXTS.noHeir))
    }
    await settleJobs(server)
    expect(await stateOf(ofBoth)).toEqual(before)

    // The way that the text names: Ferrobase then moves the reports before the time starts
    ofBoth.connection.close()
    expect(await remove(boss, pathOf(ofBoth), { to })).toMatchObject({
        status: 200,
        body: {
            reassigned: { 'core/reports.owner': MANY },
            packages: { core: { orgRulesMoved: MANY } },
        },
    })
})

test('an owner reads who can remove the account of an owner', async () => {
    const owner = await clients.signIn('owner')
    const answer = await remove(owner, 'me', { options: { first: TIME }, isDryRun: true })
    expect(answer).toMatchObject(refused(TEXTS.own('the person who manages the server')))
})

test.each([
    ['before the checks', { first: TIME }],
    ['between the writes of the rules and of the reports', { before: TIME }],
    ['after the writes', { after: TIME }],
    ['in two parts together', { before: TIME / 2, after: TIME / 2 }],
])('all parts have one limit of time, and the refusal takes all back: %s', async (_when, options) => {
    const leaver = await makeLeaver()
    const to = await clients.signIn('admin')
    const before = await stateOf(leaver)
    expect(before).toMatchObject({ rules: [{}, {}], access: [{}], account: [{}] })
    const path = `admin/users/${leaver.id}`
    const ofOther = refused(TEXTS.withHeir)
    expect(await remove(boss, path, { to, options, isDryRun: true })).toMatchObject(ofOther)
    expect(await remove(boss, path, { to, options })).toMatchObject(ofOther)
    expect(await remove(leaver, 'me', { options })).toMatchObject(refused(TEXTS.own('an owner')))
    await settleJobs(server)
    expect(await stateOf(leaver)).toEqual(before)

    // The next delete has all the time again
    leaver.connection.close()
    expect(await remove(boss, path, { to })).toMatchObject({
        status: 200,
        body: { packages: { core: { orgRulesMoved: 1, personalRulesStopped: 1 } } },
    })
})
