// A measurement for the log of the CI, not for a merge: at which limits of the CPU time does a write commit?

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { insert, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithJobs, untilPasses } from '@tinycld/core/server/internal/test-server'
import { expect, test } from 'vitest'

const LIMITS = [8, 12, 16, 20, 25, 30, 40, 50, 60, 75, 90]
const SIZES = [1000, 2000, 3000, 5000]
const ROUNDS = 3
const LIMIT = 'FERROBASE_SERVER_CODE_BEFORE_COMMIT_LIMIT_MS'

const part = (text: string, name: string) => {
    const found = text.match(new RegExp(`const ${name} = \`([\\s\\S]*?)\`\\n`))?.[1]
    if (found === undefined) throw new Error(`no ${name}`)
    return found
}
const large = readFileSync(new URL('./large-write.test.ts', import.meta.url), 'utf8')

test('the CPU time of the hook', { timeout: 900_000 }, async () => {
    const app = makeScratchApp({
        'schema.ts': part(large, 'SCHEMA'),
        'server/index.ts': part(large, 'SERVER').replace(
            "title: 'one of many'",
            "title: count % 2 === 0 ? 'one of many' : 'x'.repeat(200)"
        ),
    })
    // The jobs of the rules must not take the processor from the next write
    const engine = join(app.dir, 'packages/core/server/internal/automation/engine.ts')
    const text = readFileSync(engine, 'utf8')
    const idle = text.replace('dispatch(payload, job.attempt, db, server)', 'undefined')
    expect(idle).not.toBe(text)
    writeFileSync(engine, idle)
    const limits = join(app.dir, 'packages/core/server/internal/automation/limits.ts')
    writeFileSync(
        limits,
        readFileSync(limits, 'utf8').replace('_WRITE = 2_000', '_WRITE = 2_000_000')
    )
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    const lines: string[] = []
    try {
        for (const limit of LIMITS) {
            process.env[LIMIT] = String(limit)
            const server = await startWithJobs(() =>
                startServer({ app: app.dir, binary: app.binary, env: 'test' })
            )
            const clients = testClients(server)
            const made = async (count: number) => {
                const { connection, id } = await clients.signIn('member')
                await connection.call('widgets.makeParts', { owner: id, count })
                const answerOf = () => connection.call('widgets.answer', id)
                await untilPasses(async () => expect(await answerOf()).toMatchObject({ count }))
                const { answer } = (await answerOf()) as { answer: string }
                return answer === 'made' ? '+' : '-'
            }
            const measure = async (label: string) => {
                for (const size of SIZES) {
                    // An odd count has titles of 200 characters
                    for (const count of [size, size + 1]) {
                        let answers = ''
                        for (let round = 0; round < ROUNDS; round += 1) answers += await made(count)
                        lines.push(`HOOK-CPU ${label} limit ${limit} records ${count} ${answers}`)
                    }
                }
            }
            await measure('no-rule')
            const member = await clients.signIn('member')
            await insert(member, 'core/rules', {
                id: newId(),
                name: 'rule',
                scope: 'personal',
                owner: member.id,
                trigger_ref: 'widgets:part-added',
                conditions: { match: 'all', groups: [] },
                actions: [{ uid: 'a', ref: 'widgets:nothing', params: {} }],
            })
            await measure('rule')
            clients.close()
            await server.stop()
        }
    } finally {
        delete process.env[LIMIT]
        app.remove()
        process.stdout.write(`\n${lines.join('\n')}\n`)
    }
    // `check.mjs` shows the output only of a step that fails
    throw new Error('the measurement ended')
})
