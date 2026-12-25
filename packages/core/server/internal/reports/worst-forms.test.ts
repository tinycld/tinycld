import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { worstForms } from '@tinycld/core/shared/internal/reports/testing/worst-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// A definition comes from a user. The stack of a call to the server is 1 MiB, and that of Node is longer, so only a real
// server shows that a definition cannot use all of it. The time of this file is the time of the build and the start.

const PROBE = `
import { routes } from 'ferrobase:server'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { worstForms } from '@tinycld/core/shared/internal/reports/testing/worst-forms'
import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'

const answerTo = ({ name, spec }) => {
    try {
        const loaded = loadSpec(spec, zooSources)
        const problems = 'refusal' in loaded ? Object.values(loaded.refusal.problems) : []
        return [name, problems.map(({ message }) => message).join('; ')]
    } catch (error) {
        return [name, 'THROWN ' + error]
    }
}
routes.get('/worst-forms/:part', (_request, ctx) => {
    const start = Number(ctx.params.part)
    return Response.json(worstForms().slice(start, start + 20).map(answerTo))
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
    server = await startServer({ app: app.dir, binary: app.binary, env: 'firstrun' })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('each of the worst definitions has an answer on a real server', async () => {
    const forms = worstForms()
    const answers = new Map<string, string>()
    // A call has a limit of time, so each does a part
    for (let part = 0; part < forms.length; part += 20) {
        const answer = await server.fetch(`/api/core/worst-forms/${part}`)
        const text = await answer.text()
        expect(answer.status, text).toBe(200)
        for (const [name, message] of JSON.parse(text)) answers.set(name, message)
    }
    const wrong = forms.filter(({ name, refusal }) => {
        const message = answers.get(name) ?? 'no answer'
        return refusal === '' ? message !== '' : !message.includes(refusal)
    })
    expect(wrong.map(({ name }) => `${name}: ${answers.get(name)}`)).toEqual([])
})
