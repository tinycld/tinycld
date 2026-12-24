import assert from 'node:assert/strict'
import { test } from 'node:test'
import { playwrightArguments, testCountOf } from './e2e.mjs'

test('Playwright gets its arguments, without those of this script', () => {
    const args = ['--', '--skip-build', 'tests/e2e/smoke.spec.ts', '--', '-g', 'title']
    assert.deepEqual(playwrightArguments(args), ['tests/e2e/smoke.spec.ts', '-g', 'title'])
})

test('reads the count of tests from `playwright test --list`', () => {
    const stdout = 'Listing tests:\n  [app] › a.spec.ts:3:1 › a\nTotal: 12 tests in 2 files\n'
    assert.equal(testCountOf({ status: 0, stdout }), 12)
    assert.equal(testCountOf({ status: 0, stdout: 'Total: 0 tests in 0 files\n' }), 0)
    assert.equal(testCountOf({ status: 0, stdout: 'Total: 1 test in 1 file\n' }), 1)
})

test('a list that failed, or has no count, gives no number and never zero', () => {
    assert.equal(testCountOf({ status: 1, stdout: 'Total: 0 tests in 0 files\n' }), undefined)
    assert.equal(testCountOf({ status: 0, stdout: 'Error: no\n' }), undefined)
})
