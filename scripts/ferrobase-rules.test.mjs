// The rules of `biome-plugins/ferrobase/` with the lines that each must know. They are an interim (G184)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refusedLines } from './lint-rules.mjs'

/** The lines that the rules refuse in `file`, when it has `wrong` and then `right`. */
function check(file, wrong, right) {
    const all = [...wrong, ...right]
    const found = refusedLines({ [file]: all })[file]
    assert.deepEqual(inOrder(found, all), wrong)
}

/** The refused lines in the order of `all`: Biome gives the refusals of a file in no fixed order. */
function inOrder(found, all) {
    return found.map(({ line }) => line).sort((a, b) => all.indexOf(a) - all.indexOf(b))
}

test('a seed takes no date from the clock of the machine', () => {
    const wrong = ['const a = new Date()', 'const b = Date.now()']
    const right = ['const c = new Date(ctx.clock)', 'const d = ctx.clock.getTime()']
    check('packages/widgets/seed.ts', wrong, right)
    check('packages/widgets/server/seed-rows.ts', wrong, right)
    check('packages/widgets/seed/orders.ts', wrong, right)
    check('packages/widgets/server/orders.ts', [], wrong)
})

test('a live query has no inner, right or full join', () => {
    check(
        'packages/widgets/client/orders.ts',
        [
            'query.innerJoin({ a }, on)',
            'query.rightJoin({ a }, on)',
            'query.fullJoin({ a }, on)',
            "query.join({ a }, on, 'inner')",
            "query.join({ a }, on, 'full')",
        ],
        ['query.leftJoin({ a }, on)', "query.join({ a }, on, 'left')", "names.join(', ')"]
    )
})

test('an access rule of a schema names the roles that it permits', () => {
    const wrong = [
        "ne(user.role, 'guest')",
        "ne('guest', user.role)",
        "not(eq(user.role, 'guest'))",
        "not(inList(user.role, ['guest']))",
    ]
    const right = ["inList(user.role, ['owner'])", "eq(user.role, 'owner')", 'ne(user.id, row.id)']
    check('packages/widgets/schema.ts', wrong, right)
    check('packages/widgets/schema/orders.ts', wrong, right)
})

test('server code writes SQL as a tagged template', () => {
    check(
        'packages/widgets/server/report.ts',
        ['read.sql(text)', 'read.sql<Row>(text)', 'db.sql.raw(text)', 'tx.raw(text)'],
        [
            'read.sql`SELECT 1`',
            'db.sql`SELECT 1`',
            'read.join(parts, comma)',
            'sql.join(parts, comma)',
            'String(table.sql).match(pattern)',
        ]
    )
})

test('server code reads rows with a limit and named fields', () => {
    check(
        'packages/widgets/server/orders.ts',
        [
            "db.find('widgets/orders')",
            "db.find('widgets/orders', { where })",
            "tx.find('widgets/orders', { where, limit: 1 })",
            "ctx.admin.db.find(ORDERS, { fields: ['id'] })",
            "server.db.as(actor).find('widgets/orders', { where, orderBy })",
            "db.find('widgets/orders', { where, fields, limitless })",
            "db.find('widgets/orders', { where }) // No limit: outside the options",
            "db?.find('widgets/orders')",
            "ctx.db?.as(actor)?.find('widgets/orders', { where })",
            // The one case of two lines is the last one, so each line before it keeps its number
            "ctx.db\n    .find('widgets/orders')",
        ],
        [
            "db.find('widgets/orders', { where, fields: ['id'], limit: 1 })",
            "tx.find('widgets/orders', { where, fields, limit })",
            'server.db.as(actor).find(collection, query)',
            'rows.find(isOpen)',
            'rows.find(row => row.id === id)',
            'rows?.find(isOpen)',
            "db?.find('widgets/orders', { where, fields, limit })",
        ]
    )
    const all = (comment, fields) => [
        "db.find('widgets/links', {",
        '    where,',
        `    ${comment}`,
        `    ${fields}`,
        '})',
    ]
    const chain = find => ['ctx.db', '    .as(actor)', find]
    const files = {
        'packages/widgets/server/a.ts': all('// No limit: each link must close', "fields: ['id'],"),
        'packages/widgets/server/b.ts': all('// No limit:', "fields: ['id'],"),
        'packages/widgets/server/c.ts': all('// No limit: each link must close', ''),
        'packages/widgets/server/d.ts': chain("    .find('widgets/orders')"),
        'packages/widgets/server/e.ts': chain("    .find('widgets/orders', { where })"),
        'packages/widgets/server/f.ts': chain(
            "    .find('widgets/orders', { where, fields, limit })"
        ),
    }
    const found = refusedLines(files)
    assert.deepEqual(
        Object.values(found).map(lines => lines.length),
        [0, 1, 1, 1, 1, 0]
    )
})

const SPECS = ['tests/e2e/orders.spec.ts', 'packages/widgets/tests/helpers.ts']

/** As `check`, but one line can have two refusals. */
function checkSpec(wrong, right) {
    for (const file of SPECS) {
        const all = [...wrong, ...right]
        const found = refusedLines({ [file]: all })[file]
        assert.deepEqual([...new Set(inOrder(found, all))], wrong)
    }
}

test('an e2e spec waits for a signal, not for time or for an address', () => {
    checkSpec(
        [
            'await page.waitForTimeout(100)',
            'await new Promise(resolve => setTimeout(resolve, 100))',
            'await new Promise<void>(r => { window.setTimeout(r, 1) })',
            'await page.evaluate(() => new Promise(resolve => setTimeout(() => resolve(1), 250)))',
            "import { setTimeout as sleep } from 'node:timers/promises'",
            "await page.waitForLoadState('networkidle')",
            "await page.goto('/', { waitUntil: 'networkidle' })",
            'await tab.waitForURL(/from=/)',
        ],
        [
            'await page.clock.runFor(100)',
            'await new Promise(requestAnimationFrame)',
            'await new Promise(resolve => socket.once(resolve))',
            'setTimeout(() => link.click(), 1)',
        ]
    )
})

test('an e2e spec has no longer limit, no retry and no serial run', () => {
    checkSpec(
        [
            'test.setTimeout(1000)',
            'test.slow()',
            'testInfo.setTimeout(1000)',
            'page.setDefaultTimeout(1000)',
            "test.describe.configure({ mode: 'serial' })",
            "test.describe.serial('a', run)",
            'test.describe.configure({ retries: 2 })',
            'await expect(a).toBeVisible({ timeout: 5_001 })',
            'await expect(a).toBeVisible({ timeout: 10000 })',
            'await expect(a).toBeVisible({ timeout: 60 * 1000 })',
            'await expect(a).toBeVisible({ timeout: 6e4 })',
            'await expect(a).toBeVisible({ timeout: 6E4 })',
            'await expect(a).toBeVisible({ timeout: 0 })',
            'await expect(a).toBeVisible({ timeout: 0.0 })',
            'await expect(a).toBeVisible({ timeout: (60000) })',
            'await expect(a).toBeVisible({ timeout: 60 * 1000 * 2 })',
            'await expect(a).toBeVisible({ timeout: slow ? 60000 : 5000 })',
            'await expect(a).toBeVisible({ timeout: Math.max(10000, n) })',
            "await expect(a).toBeVisible({ timeout: '60000' })",
            'await expect(a).toBeVisible({ timeout: slow ? 5000 : 6e4 })',
            'await expect(a).toBeVisible({ timeout: n || 6e4 })',
            'await expect(a).toBeVisible({ timeout: -6e4 })',
        ],
        [
            'await expect(a).toBeVisible({ timeout: 5_000 })',
            'await expect(a).toBeVisible({ timeout: 5000 })',
            'await expect(a).toBeVisible({ timeout: 100 })',
            'await expect(a).toBeVisible({ timeout: 10 })',
            'window.setTimeout(run, 100)',
        ]
    )
})

test('an e2e spec makes no worker fixture and starts no server', () => {
    checkSpec(
        [
            "const fixture = [make, { scope: 'worker' }]",
            "import { startServer } from '@ferrobase/client/testing'",
        ],
        ["const fixture = [make, { scope: 'test' }]", 'const second = await startSecondServer()']
    )
})

test('the harness of the e2e run can do what a spec cannot', () => {
    const file = 'tests/e2e/harness/test.ts'
    const lines = ["const fixture = [make, { scope: 'worker' }]", 'test.setTimeout(1)']
    assert.deepEqual(refusedLines({ [file]: lines })[file], [])
})

test('a generic rule names nothing of TinyCld', () => {
    const names = [
        'seed-clock',
        'live-query-inner-join',
        'role-by-name',
        'sql-text',
        'find-bounds',
        'e2e-waits',
        'e2e-limits',
        'e2e-server',
    ]
    for (const name of names) {
        const rule = readFileSync(
            new URL(`../biome-plugins/ferrobase/${name}.grit`, import.meta.url),
            'utf8'
        )
        assert.doesNotMatch(rule, /tinycld|guest/i, name)
    }
})
