// The rules of `biome-plugins/ferrobase/` with the lines that each must know. They are an interim (G184)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refusedLines } from './lint-rules.mjs'

/** The lines that the rules refuse in `file`, when it has `wrong` and then `right`. */
function check(file, wrong, right) {
    const found = refusedLines({ [file]: [...wrong, ...right] })[file]
    assert.deepEqual(
        found.map(({ line }) => line),
        wrong
    )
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
        ],
        [
            "db.find('widgets/orders', { where, fields: ['id'], limit: 1 })",
            "tx.find('widgets/orders', { where, fields, limit })",
            'server.db.as(actor).find(collection, query)',
            'rows.find(isOpen)',
            'rows.find(row => row.id === id)',
        ]
    )
    const all = (comment, fields) => [
        "db.find('widgets/links', {",
        '    where,',
        `    ${comment}`,
        `    ${fields}`,
        '})',
    ]
    const files = {
        'packages/widgets/server/a.ts': all('// No limit: each link must close', "fields: ['id'],"),
        'packages/widgets/server/b.ts': all('// No limit:', "fields: ['id'],"),
        'packages/widgets/server/c.ts': all('// No limit: each link must close', ''),
    }
    const found = refusedLines(files)
    assert.deepEqual(
        Object.values(found).map(lines => lines.length),
        [0, 1, 1]
    )
})

test('a generic rule names nothing of TinyCld', () => {
    const names = ['seed-clock', 'live-query-inner-join', 'role-by-name', 'sql-text', 'find-bounds']
    for (const name of names) {
        const rule = readFileSync(
            new URL(`../biome-plugins/ferrobase/${name}.grit`, import.meta.url),
            'utf8'
        )
        assert.doesNotMatch(rule, /tinycld|guest/i, name)
    }
})
