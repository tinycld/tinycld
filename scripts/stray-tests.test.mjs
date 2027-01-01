import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import vitestConfig from '../vitest.config.ts'
import { strayTests } from './stray-tests.mjs'

const { include } = vitestConfig.test

test('names each unit test that the Vitest config does not include', t => {
    const appDir = mkdtempSync(join(tmpdir(), 'tinycld-stray-tests-'))
    t.after(() => rmSync(appDir, { recursive: true, force: true }))
    for (const file of [
        'packages/fruit/server/list.test.ts',
        'packages/fruit/server/deep/er/list.test.ts',
        'packages/fruit/lib/sort.test.ts',
        'packages/fruit/shared/name.test.ts',
        'packages/fruit/shared/deep/er/name.test.ts',
        'packages/fruit/shared/name.native.test.ts',
        'packages/fruit/lib/view.test.tsx',
        'packages/fruit/hooks/use-fruit.test.ts',
        'packages/fruit/sort.test.ts',
        'packages/fruit/tests/list.spec.ts',
        'packages/fruit/node_modules/dep/dep.test.ts',
        'packages/fruit/lib/node_modules/dep/dep.test.ts',
        'packages/fruit/.old/list.test.ts',
        'packages/veg/ui/leaf.test.tsx',
        'lib/emoji/faces.test.ts',
        'lib/view.test.tsx',
        'legacy/core/old.test.ts',
        'app/a/index.test.tsx',
        'tests/e2e/harness/totp.test.ts',
        'tests/e2e/smoke.spec.ts',
        'native/view.test.ts',
        'root.test.ts',
        'node_modules/dep/dep.test.ts',
        // Output that git ignores
        'android/app/build/left.test.ts',
        'ios/Pods/left.test.ts',
        'build/left.test.ts',
        'dist/left.test.ts',
        'tmp/left.test.ts',
        'test-results/left.test.ts',
        'playwright-report/left.test.ts',
        'packages/fruit/dist/left.test.ts',
        'packages/fruit/test-results/deep/left.test.ts',
    ]) {
        mkdirSync(join(appDir, dirname(file)), { recursive: true })
        writeFileSync(join(appDir, file), '')
    }
    const fruit = [
        'packages/fruit/hooks/use-fruit.test.ts',
        'packages/fruit/lib/view.test.tsx',
        'packages/fruit/sort.test.ts',
    ]
    assert.deepEqual(strayTests({ appDir, include }), [
        'app/a/index.test.tsx',
        'lib/emoji/faces.test.ts',
        'lib/view.test.tsx',
        'native/view.test.ts',
        ...fruit,
        'packages/veg/ui/leaf.test.tsx',
        'root.test.ts',
        'tests/e2e/harness/totp.test.ts',
    ])
    assert.deepEqual(strayTests({ appDir, include, root: 'packages/fruit' }), fruit)
})

test('an app with no package has no stray test', t => {
    const appDir = mkdtempSync(join(tmpdir(), 'tinycld-stray-tests-'))
    t.after(() => rmSync(appDir, { recursive: true, force: true }))
    assert.deepEqual(strayTests({ appDir, include }), [])
})
