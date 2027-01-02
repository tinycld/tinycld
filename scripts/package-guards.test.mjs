import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import { guardProblems } from './package-guards.mjs'

const dir = mkdtempSync(join(tmpdir(), 'tinycld-package-guards-'))
after(() => rmSync(dir, { recursive: true, force: true }))

// The check loads built server code. So the test builds this file too: Node cannot load its import of core by name.
const CORE = join(import.meta.dirname, '../packages/core')
const PKGACCESS = join(dir, 'pkgaccess.mjs')
await build({
    entryPoints: [join(CORE, 'server/pkgaccess/index.ts')],
    outfile: PKGACCESS,
    bundle: true,
    format: 'esm',
    alias: { '@tinycld/core': CORE },
})
let modules = 0

/** The problems of a package `widgets` with two collections, for the text of its server module. */
function problemsOf(text, collections = ['parts', 'tools'], hasShareSlot = false) {
    modules += 1
    const entry = join(dir, `widgets-${modules}.mjs`)
    writeFileSync(
        entry,
        `import { hooks, reject, routes, rpc } from 'ferrobase:server/widgets'
import { guardPackageWrites, requirePackageWrite } from '${PKGACCESS}'
${text}`
    )
    return guardProblems({ name: 'widgets', collections, entry, hasShareSlot })
}

const missing = address =>
    `${address}: a user with read-only access can write in it. Give it to guardPackageWrites, or to unguardedCollections with a reason`

test('each collection in a call is guarded', async () => {
    const both = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])`
    assert.deepEqual(await problemsOf(both), [])
    const two = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])
guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/tools'])`
    assert.deepEqual(await problemsOf(two), [])
})

test('the form of the call has no effect: the code runs', async () => {
    const computed = `const guard = guardPackageWrites
const names = ['parts', 'tools'].map(name => 'widgets/' + name)
guard({ hooks, reject }, 'widgets', names)`
    assert.deepEqual(await problemsOf(computed), [])
})

test('a forgotten collection is a problem', async () => {
    const one = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])`
    assert.deepEqual(await problemsOf(one), [missing('widgets/tools')])
})

test('a call in a comment, in a text or in a function that does not run guards nothing', async () => {
    const all = [missing('widgets/parts'), missing('widgets/tools')]
    const call = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])`
    assert.deepEqual(await problemsOf(`// ${call}`), all)
    assert.deepEqual(await problemsOf(`export const text = "${call}"`), all)
    assert.deepEqual(await problemsOf(`rpc.define('widgets.x', () => { ${call} })`), all)
})

test('another guard is not the guard of the access', async () => {
    const own = operation => `hooks.guard('widgets/parts', '${operation}', async context => {
    if (context.values.title) await requirePackageWrite({ db: context.db, reject }, context.user, 'widgets')
})
hooks.guard('widgets/parts', '${operation}', () => { throw reject('closed', 'No') })`
    const text = ['create', 'update', 'delete'].map(own).join('\n')
    assert.deepEqual(await problemsOf(text, ['parts']), [missing('widgets/parts')])
})

/** Guards of each operation of `widgets/parts`, with the function `run`. */
const guardsWith = run => `for (const operation of ['create', 'update', 'delete']) {
    hooks.guard('widgets/parts', operation, ${run})
}`
const check = `requirePackageWrite({ db: context.db, reject }, context.user, 'widgets')`

test('a guard that looks at the write in any form does not count', async () => {
    const looks = [
        `async ({ user, db, ...rest }) => { if (rest.values) await requirePackageWrite({ db, reject }, user, 'widgets') }`,
        `async context => { if (!('old' in context)) await ${check} }`,
        `async context => { const all = { ...context }; if (!all.old) await ${check} }`,
        `async context => { if (!Object.hasOwn(context, 'old')) await ${check} }`,
        `async context => { if (Object.keys(context.user).length < 9) await ${check} }`,
        `async context => { try { if (context.old) return } catch {} await ${check} }`,
    ]
    for (const run of looks) {
        const problems = await problemsOf(guardsWith(run), ['parts'])
        assert.deepEqual(problems, [missing('widgets/parts')], run)
    }
})

test('a guard that reads another record or a setting does not count', async () => {
    const looks = [
        `async context => { if (!(await context.db.get('widgets/tools', 'open'))) await ${check} }`,
        `async context => { if ((await context.db.find('widgets/tools', {})).length === 0) await ${check} }`,
        `async context => { if (!(await context.db.get('users', 'someone'))) await ${check} }`,
        `async context => { if (config.get('strict')) await ${check} }`,
    ]
    for (const run of looks) {
        const text = `import { config } from 'ferrobase:server/widgets'\n${guardsWith(run)}`
        assert.deepEqual(await problemsOf(text, ['parts']), [missing('widgets/parts')], run)
    }
})

const late =
    'widgets/parts: its guard comes after the server code reads a setting, so it can depend on the setting. Call guardPackageWrites before that, in a file that the server entry imports first'
const guardParts = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])`

test('a call that can depend on a setting does not count', async () => {
    const conditions = [
        [`if (config.get('strict')) ${guardParts}`, late],
        [`if (config.get('mode') !== 'open') ${guardParts}`, late],
        // In the check, this call does not run
        [`if (!config.get('open')) ${guardParts}`, missing('widgets/parts')],
    ]
    for (const [condition, problem] of conditions) {
        const text = `import { config } from 'ferrobase:server/widgets'\n${condition}`
        assert.deepEqual(await problemsOf(text, ['parts']), [problem], condition)
    }
})

test('a package can read a setting when the module loads, after its guards', async () => {
    const text = `import { config } from 'ferrobase:server/widgets'
${guardParts}
const hosts = config.get('hosts').split(',').map(host => \`https://\${host}\`)
const limit = config.get('limit') * 2
if (config.get('sync')) rpc.define('widgets.sync', () => [hosts, limit])`
    assert.deepEqual(await problemsOf(text, ['parts']), [])
})

test('a guard of only some operations is a problem', async () => {
    const text = `for (const operation of ['create', 'update']) {
    hooks.guard('widgets/parts', operation, ({ user, db }) => requirePackageWrite({ db, reject }, user, 'widgets'))
}`
    assert.deepEqual(await problemsOf(text, ['parts']), [missing('widgets/parts')])
})

test('a guard beside other guards of the same collection counts', async () => {
    const text = `hooks.guard('widgets/parts', 'create', ({ values }) => { values.title.trim() })
guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])
hooks.before('widgets/parts', 'create', () => {})
routes.get('/parts', () => new Response())`
    assert.deepEqual(await problemsOf(text, ['parts']), [])
})

test('a collection with a reason needs no guard', async () => {
    const guard = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])`
    const reason = `export const unguardedCollections = { 'widgets/tools': 'The rules refuse each user.' }`
    assert.deepEqual(await problemsOf(`${guard}\n${reason}`), [])
})

test('an exception must be of a collection with no guard, and have a reason', async () => {
    const text = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts'])
export const unguardedCollections = { 'widgets/parts': 'Old', 'widgets/tools': ' ', 'widgets/gone': 'Old' }`
    assert.deepEqual(await problemsOf(text), [
        'widgets/parts: it has a guard, so remove it from unguardedCollections',
        'widgets/tools: unguardedCollections has no reason for it',
        'widgets/gone: unguardedCollections names it, and the schema does not have it',
    ])
})

test('a package with a schema and no server code has no guard', async () => {
    const problems = await guardProblems({ name: 'widgets', collections: ['parts'] })
    assert.deepEqual(problems, [missing('widgets/parts')])
})

test('server code that does not load is an error, and not a pass', async () => {
    await assert.rejects(problemsOf(`throw new Error('broken')`), /broken/)
    await assert.rejects(problemsOf(`import 'ferrobase:other'`), /protocol 'ferrobase:'/)
})

/** A guard of both collections, with `check` as the share function of the update of a part. */
const shared =
    check => `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'], {
    ofShares: { 'widgets/parts': { update: ${check} } },
})`

const ofShares = `async (row, { user, db }) =>
    (await db.find('widgets/shares', { where: { part: { _eq: row.id }, user: { _eq: user.id } } })).length > 0`

test('a share function that asks for a share passes, with the slot in the manifest', async () => {
    assert.deepEqual(await problemsOf(shared(ofShares), ['parts', 'tools'], true), [])
})

test('a share function that permits with no share is a problem', async () => {
    assert.deepEqual(await problemsOf(shared('() => true'), ['parts', 'tools'], true), [
        'widgets/parts: its share function of update permits a guest with no share',
    ])
})

test('a share function that trusts a field of the row is a problem', async () => {
    const check = shared('(row, { user }) => row.owner === user.id')
    assert.deepEqual(await problemsOf(check, ['parts', 'tools'], true), [
        'widgets/parts: its share function of update permits a guest with no share',
    ])
})

test('a share function that permits a row with no field is a problem', async () => {
    const permits = ['widgets/parts: its share function of update permits a guest with no share']
    const none = shared("row => !('part' in row)")
    assert.deepEqual(await problemsOf(none, ['parts', 'tools'], true), permits)
    const trusted = shared("(row, { user }) => !('part' in row) && row.owner === user.id")
    assert.deepEqual(await problemsOf(trusted, ['parts', 'tools'], true), permits)
    const own = shared("(row, { user }) => Object.hasOwn(row, 'owner') && row.owner === user.id")
    assert.deepEqual(await problemsOf(own, ['parts', 'tools'], true), permits)
})

test('a share function that fails over an empty database is a problem', async () => {
    const [problem, ...others] = await problemsOf(
        shared('(row) => row.path.length.deep.more'),
        ['parts', 'tools'],
        true
    )
    assert.match(problem, /^widgets\/parts: its share function of update fails .*more/)
    assert.deepEqual(others, [])
})

test('share functions and the slot `core.guestShares` come together', async () => {
    assert.deepEqual(await problemsOf(shared(ofShares), ['parts', 'tools'], false), [
        "widgets: it gives ofShares to guardPackageWrites, and its manifest gives nothing to the slot 'core.guestShares'. The app would stay closed to a guest",
    ])
    const plain = `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])`
    assert.deepEqual(await problemsOf(plain, ['parts', 'tools'], true), [
        "widgets: its manifest gives to the slot 'core.guestShares', and it gives no ofShares to guardPackageWrites. A guest would see an app with nothing to do",
    ])
})
