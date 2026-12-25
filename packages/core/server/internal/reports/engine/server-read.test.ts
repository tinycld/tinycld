// The SQLite of the server is older than that of Node, so the functions of the engine run here too.
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type SignedIn, startServer, type TestServer } from '@ferrobase/client/testing'
import { sqlCases } from '@tinycld/core/server/internal/reports/engine/testing/sql-cases'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

const PROBE = `
import { routes } from 'ferrobase:server'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { alias, field, rowsSql, sql, statement, table } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { sqlCases } from '@tinycld/core/server/internal/reports/engine/testing/sql-cases'

const answerOf = async (db, statement) => {
    try {
        const [row] = await db.read(read => serverRead(read).all(statement, { timeoutMs: 5000 }))
        return row.value
    } catch (error) {
        return { code: error.code, message: error.message }
    }
}
routes.get('/sql-cases', async (_request, ctx) => {
    const answers = []
    for (const { statement } of sqlCases) answers.push(await answerOf(ctx.db, statement))
    return Response.json(answers)
})
routes.get('/user-names', async (_request, ctx) => {
    const v = alias('v')
    const users = rowsSql\`SELECT \${field('users', 'name')} AS name FROM \${table('users')}\`
    const names = statement([{ name: v, rows: users }], sql\`SELECT \${v}.name || \${'!'} AS name FROM \${v} ORDER BY 1\`)
    return Response.json(await ctx.db.read(async read => {
        const reader = serverRead(read)
        const batches = []
        for await (const batch of reader.stream(names, { timeoutMs: 5000, batch: 1 })) batches.push(batch)
        return { batches, collections: reader.collections() }
    }))
})
`

let app: ScratchApp
let server: TestServer
let ann: SignedIn

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'sql-probe.ts'), PROBE)
    appendFileSync(join(core, 'index.ts'), "\nimport './sql-probe'\n")
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    ann = await server.signIn()
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('each function has the same value in the SQLite of the server', async () => {
    const answer = await ann.fetch('/api/core/sql-cases')
    expect(answer.status).toBe(200)
    const answers: unknown[] = await answer.json()
    const wrong = sqlCases.flatMap(({ name, want }, index) => {
        const found = answers[index]
        const isRight =
            typeof want === 'object' && want !== null
                ? expect.objectContaining(want).asymmetricMatch(found)
                : Object.is(found, want)
        return isRight ? [] : [{ name, want, found }]
    })
    expect(wrong).toEqual([])
})

test('a stream on the server has the rows of the collection', async () => {
    const answer = await ann.fetch('/api/core/user-names')
    expect(answer.status).toBe(200)
    const { batches, collections } = await answer.json()
    expect(batches.flat()).toContainEqual({ name: expect.stringMatching(/!$/) })
    expect(batches.map((batch: unknown[]) => batch.length)).toEqual(batches.map(() => 1))
    expect(collections).toEqual(['users'])
})
