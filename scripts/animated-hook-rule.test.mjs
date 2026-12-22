import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RULE = join(APP_DIR, 'biome-plugins/animated-hook-dependencies.grit')

const WRONG = [
    'useAnimatedStyle(() => ({ opacity: a.value }))',
    'useAnimatedProps(() => ({ d: a.value }))',
    'useDerivedValue(() => a.value)',
    'useDerivedValue(() => a.value, undefined)',
    // The text ends with a bracket, but there is no array
    'useDerivedValue(() => list.value[0])',
    'useDerivedValue(() => a.value, list[0])',
    'useAnimatedReaction(() => a.value, value => save(value))',
    'useAnimatedReaction(() => a.value, value => save.value[value])',
    // The array of this hook is the third argument
    'useAnimatedReaction(() => a.value, [a])',
]
const RIGHT = [
    'useAnimatedStyle(() => ({ opacity: a.value }), [a])',
    'useAnimatedStyle(\n    () => {\n        return { opacity: a.value }\n    },\n    [a, b],\n)',
    'useAnimatedProps(() => ({ d: a.value }), [a], adapter)',
    'useDerivedValue(() => a.value, [])',
    'useAnimatedReaction(() => a.value, value => save(value), [a])',
    'useAnimatedReaction(\n    () => a.value,\n    value => save(value),\n    [a],\n)',
    'useAnimatedScrollHandler(() => {})',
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

test('refuses an animated hook with no dependency array', t => {
    assert.deepEqual(refused(t, WRONG), WRONG)
})

test('takes an animated hook with its array, and each other hook', t => {
    // The last call shows that the rule ran
    assert.deepEqual(refused(t, [...RIGHT, WRONG[0]]), [WRONG[0]])
})
