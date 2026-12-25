import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { worstForms } from '@tinycld/core/shared/internal/reports/testing/worst-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// A definition comes from a user. The stack of a call to the server is 1 MiB, and that of Node is longer, so only a real
// server shows that a definition cannot use all of it. The time of this file is the time of the build and the start.

const PROBE = `
import { routes } from 'ferrobase:server'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'

routes.post('/worst-form', async request => {
    const spec = await request.json()
    try {
        const loaded = loadSpec(spec, zooSources)
        const problems = 'refusal' in loaded ? Object.values(loaded.refusal.problems) : []
        return new Response(problems.map(({ message }) => message).join('; '))
    } catch (error) {
        return new Response('THROWN ' + error)
    }
}, { public: true })
`

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    // In core: a package cannot import the definition
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'worst-forms-probe.ts'), PROBE)
    appendFileSync(join(core, 'index.ts'), "\nimport './worst-forms-probe'\n")
    // Beside the app, so `app.remove()` removes the log too
    const logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithLog(logs, binary =>
        startServer({ app: app.dir, binary, env: 'firstrun' })
    )
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('each of the worst definitions has an answer on a real server', async () => {
    const wrong: string[] = []
    // One in each call, as a client sends it. The memory of a call is too small to make them all there
    for (const { name, spec, refusal } of worstForms()) {
        const message = await withLog(server, async () => {
            const body = JSON.stringify(spec)
            const answer = await server.fetch('/api/core/worst-form', { method: 'POST', body })
            const text = await answer.text()
            expect(answer.status, `${name}: ${text}`).toBe(200)
            return text
        })
        const isRight = refusal === '' ? message === '' : message.includes(refusal)
        if (!isRight) wrong.push(`${name}: ${message}`)
    }
    expect(wrong).toEqual([])
})
