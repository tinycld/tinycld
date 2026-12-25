import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { exportDigests } from './testing/engine-cases'

// The writers in the engine of the server, which has no Intl and no Node. No package can import them, so the seed of
// the copy of core is one that runs them.

const SCHEMA = `
import { collection, defineSchema, text } from '@ferrobase/client/schema'
export default defineSchema({ notes: collection({ fields: { note: text() } }) })
`

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
import { exportDigests } from './server/internal/reports/export/testing/engine-cases'
export default defineSeed(async ctx => {
    ctx.log.warn('widgets.seed', ['intl', typeof Intl].join('='))
    for (const line of exportDigests()) ctx.log.warn('widgets.seed', ['file', line].join('='))
})
`

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'schema.ts': SCHEMA })
    writeFileSync(join(app.dir, 'packages/core/seed.ts'), SEED)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
})

afterAll(() => app.remove())

test('each file has the same bytes in the engine of the server as in Node', () => {
    const log = app.seed('export')
    const lines = [...log.matchAll(/message="(\w+=\S+)"/g)].map(([, line]) => line)
    expect(lines).toEqual(['intl=undefined', ...exportDigests().map(line => `file=${line}`)])
})
