import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RULE = join(APP_DIR, 'biome-plugins/live-query-key.grit')

const WRONG = [
    'useLiveQuery(q => q.from({ part: parts }))',
    'useLiveQuery(q =>\n    q.from({ part: parts }).where(({ part }) => eq(part.order, id))\n)',
    'useLiveQuery({ query: q => q.from({ part: parts }) })',
    'useLiveSuspenseQuery(q => q.from({ part: parts }))',
    'useLiveInfiniteQuery(q => q.from({ part: parts }), { pageSize: 20 })',
    'useMyLiveQuery((q, { userId }) => q.from({ part: parts }))',
    'useLiveQuery<Parts>(q => q.from({ part: parts }))',
    // An empty key names nothing, and the library takes it as no key
    'useLiveQuery({ queryKey: [], query: q => q.from({ part: parts }) })',
    'useMyLiveQuery((q, { userId }) => q.from({ part: parts }), { queryKey: [] })',
    // A field of a row is no key
    'useLiveQuery(q => q.from({ part: parts }).where(({ part }) => eq(part.queryKey, id)))',
]
const RIGHT = [
    "useLiveQuery({ queryKey: ['parts'], query: q => q.from({ part: parts }) })",
    'useLiveQuery({ queryKey, query: q => q.from({ part: parts }) })',
    "useLiveInfiniteQuery(q => q.from({ part: parts }), { queryKey: ['parts'], pageSize: 20 })",
    "useMyLiveQuery((q, { userId }) => q.from({ part: parts }), { queryKey: ['parts'] })",
    'useQuery(options)',
]

/** The first line of each call that the rule refuses. */
function refused(t, calls) {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-lint-rule-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const config = { root: true, plugins: [RULE], linter: { rules: { preset: 'none' } } }
    writeFileSync(join(dir, 'biome.json'), JSON.stringify(config))
    const source = calls.map((call, index) => `const v${index} = ${call}`).join('\n')
    writeFileSync(join(dir, 'calls.ts'), `${source}\n`)
    const biome = join(APP_DIR, 'node_modules/.bin/biome')
    const args = ['lint', '--max-diagnostics=none', '--reporter=github', 'calls.ts']
    const { stdout } = spawnSync(biome, args, { cwd: dir, encoding: 'utf8' })
    const lines = source.split('\n')
    return [...stdout.matchAll(/,line=(\d+),/g)].map(([, line]) =>
        lines[Number(line) - 1].replace(/^const v\d+ = /, '')
    )
}

test('refuses a live query with no key', t => {
    const firstLines = WRONG.map(call => call.split('\n')[0])
    assert.deepEqual(refused(t, WRONG), firstLines)
})

test('takes a live query with a key, and each other hook', t => {
    // The last call shows that the rule ran
    assert.deepEqual(refused(t, [...RIGHT, WRONG[0]]), [WRONG[0]])
})
