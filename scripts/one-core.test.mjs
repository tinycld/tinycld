import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { coreOutcome, sourcesOf } from './one-core.mjs'

const AUTH = 'packages/core/lib/auth.ts'
const OTHER = 'packages/core/lib/errors.ts'

test('one copy of each module is ok', () => {
    const outputs = [
        { file: 'assets/a.js', sources: [AUTH, 'app/index.tsx'] },
        { file: 'assets/b.js', sources: [OTHER, 'node_modules/one/dist/esm/index.mjs'] },
    ]
    assert.deepEqual(coreOutcome(outputs), { status: 'ok' })
})

test('a module that comes through the link in node_modules fails', () => {
    const outputs = [
        { file: 'a.js', sources: [AUTH, 'node_modules/@tinycld/core/lib/errors.ts'] },
        { file: 'b.js', sources: ['../app/node_modules/@tinycld/core/lib/auth.ts'] },
    ]
    const { status, output } = coreOutcome(outputs)
    assert.equal(status, 'failed')
    assert.match(output, /node_modules\/@tinycld\/core\/lib\/errors\.ts is in a\.js/)
    assert.match(output, /node_modules\/@tinycld\/core\/lib\/auth\.ts is in b\.js/)
})

test('a module that is in the output twice fails, in two files or in one', () => {
    const inTwo = [
        { file: 'a.js', sources: [AUTH] },
        { file: 'b.js', sources: [AUTH] },
    ]
    assert.deepEqual(coreOutcome(inTwo), {
        status: 'failed',
        output: `${AUTH} is 2 times in: a.js, b.js`,
    })
    const inOne = [{ file: 'a.js', sources: [`${AUTH}?copy`, `../${AUTH}`] }]
    assert.match(coreOutcome(inOne).output, /is 2 times in: a\.js, a\.js/)
})

test('maps with no module of core fail', () => {
    for (const outputs of [[], [{ file: 'a.js', sources: ['app/index.tsx'] }]]) {
        assert.deepEqual(coreOutcome(outputs), {
            status: 'failed',
            output: 'no module of packages/core/ is in the source maps',
        })
    }
})

test('the sources come from the map of each script, and not from a style map', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-one-core-'))
    try {
        mkdirSync(join(dir, 'assets'))
        writeFileSync(join(dir, 'assets/a.js.map'), JSON.stringify({ sources: [AUTH] }))
        writeFileSync(join(dir, 'assets/a.css.map'), JSON.stringify({ sources: ['global.css'] }))
        assert.deepEqual(sourcesOf(dir), [{ file: 'assets/a.js', sources: [AUTH] }])
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})
