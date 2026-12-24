// How many rows the deletes of notifications read when the table has many old rows. A fast answer hides a wrong index until
// the table is large, so the test counts the rows, and not the time.

import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startServer } from '@ferrobase/client/testing'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog } from '@tinycld/core/server/internal/server-log'
import { startWithJobs, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

/** Takes the reads of a job, and makes each one again on a table that has lost a column. It gives the errors. */
const PROBE = `
import { rpc } from 'ferrobase:server'
import { deleteUnreadOf } from '@tinycld/core/server/internal/notify/deleted-user'
import { withdraw } from '@tinycld/core/server/internal/notify/withdraw'

const record = { collection: 'widgets/notes', id: 'own' }
const jobs = {
    withdraw: db => withdraw({ record, userIds: null, until: 1 }, db),
    'withdraw for some users': db => withdraw({ record, userIds: ['own'], until: 1 }, db),
    'deleted user': db => deleteUnreadOf('own', db),
}
rpc.define('core.probeReads', async ({ job }, ctx) => {
    const reads = []
    const answer = { group: ['x'], values: { rows: 1, first: '0', last: '0' } }
    const aggregate = async (...read) => {
        reads.push(read)
        return [answer]
    }
    await jobs[job]({ aggregate, transaction: async () => {} })
    const errors = []
    for (const read of reads) {
        await ctx.admin.db.aggregate(...read).catch(error => errors.push(error.message))
    }
    return errors
})
`

const JOBS = ['withdraw', 'withdraw for some users', 'deleted user']
const OLD_ROWS = 20_000
const OWN_ROWS = 10

/**
 * The old rows are of few users and few records, so the statistics say that each of these has thousands of rows. With many
 * of one of them, SQLite has a good index for the withdraw for some users, and a wrong index does not show.
 */
const FILL = `
WITH RECURSIVE one(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM one WHERE n + 1 < :all)
INSERT INTO core_notifications
    (id, user, type, package, title, is_read, is_dismissed, created_at, record_collection, record_id)
SELECT
    '01' || hex(randomblob(12)), iif(n < :own, 'own', 'user' || n % 4), 'x', 'x', 'x', n >= :own AND n % 5 > 0, 0, n,
    'widgets/notes', iif(n < :own, 'own', 'record' || n % 4)
FROM one`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let copy = ''
/** The SQL of Ferrobase for the reads of each job. */
const statements = new Map<string, string[]>()

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const code = join(app.dir, 'packages/core/server')
    const entry = join(code, 'index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(code, 'probe.ts'), PROBE)
    let directory = ''
    server = await startWithJobs(() => {
        directory = process.env.TMPDIR ?? ''
        return startWithLog(app.dir, binary => startServer({ app: app.dir, binary, env: 'test' }))
    })
    clients = testClients(server)
    const { connection } = await clients.signIn('owner')

    const [path = ''] = globSync(join(directory, '*/db/data.sqlite'))
    copy = join(app.dir, 'copy.sqlite')
    const database = new DatabaseSync(path)
    database.exec('PRAGMA busy_timeout = 5000')
    database.prepare('VACUUM INTO ?').run(copy)
    // Only the error of a statement that SQLite cannot read has the text of the statement
    database.exec('ALTER TABLE core_notifications RENAME COLUMN id TO lost')
    database.close()
    for (const job of JOBS) {
        const errors = (await connection.call('core.probeReads', { job })) as string[]
        const texts = errors.map(error => / in (SELECT .*) at offset /.exec(error)?.[1] ?? error)
        statements.set(job, texts)
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const VALUES: Record<string, string | number> = {
    created_at: OLD_ROWS,
    is_read: 0,
    record_collection: 'widgets/notes',
    record_id: 'own',
    user: 'own',
}

/** The values of the `?`. The field of a condition stands before each of its `?`. */
function valuesOf(sql: string) {
    let ofIds = 0
    return [...sql.matchAll(/\?/g)].map(({ index }) => {
        const before = sql.slice(0, index)
        if (before.endsWith('LIMIT ')) return 1000
        const field = [...before.matchAll(/r\."(\w+)"/g)].at(-1)?.[1] ?? ''
        if (field !== 'id') return VALUES[field]
        // From the start of the ids to their end. Each of the two conditions has three `?`
        ofIds += 1
        return ofIds <= 3 ? '' : '~'
    })
}

test.each(JOBS)('reads only the rows that it deletes: %s', job => {
    const database = new DatabaseSync(copy, { enableForeignKeyConstraints: false })
    try {
        database.exec('DELETE FROM core_notifications')
        database.prepare(FILL).run({ all: OLD_ROWS + OWN_ROWS, own: OWN_ROWS })
        // Ferrobase makes the statistics in the same way, one time in a day
        database.exec('PRAGMA analysis_limit = 1000; ANALYZE')
        let checks = 0
        // Each condition asks for the type of the value of the row
        database.function('typeof', { deterministic: true }, value => {
            checks += 1
            if (value === null) return 'null'
            return typeof value === 'string' ? 'text' : 'integer'
        })
        const reads = statements.get(job) ?? []
        // The count of the rows, and their ids
        expect(reads).toHaveLength(2)
        for (const sql of reads) {
            checks = 0
            const rows = database.prepare(sql).all(...valuesOf(sql))
            const count = sql.startsWith('SELECT COUNT') ? rows[0]?.['COUNT(*)'] : rows.length
            expect(count).toBe(OWN_ROWS)
            expect(checks).toBeGreaterThan(0)
            expect(checks).toBeLessThan(OLD_ROWS / 10)
        }
    } finally {
        database.close()
    }
})
