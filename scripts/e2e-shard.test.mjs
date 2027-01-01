import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filesOfList, shardArgument, shardFiles, timesOfLog } from './e2e-shard.mjs'

const files = counts => new Map(Object.entries(counts))

test('each file is in exactly one shard', () => {
    const all = files({ a: 3, b: 1, c: 7, d: 2, e: 2 })
    const got = [1, 2, 3].flatMap(index => shardFiles(all, {}, { index, total: 3 }))
    assert.deepEqual(got.toSorted(), ['a', 'b', 'c', 'd', 'e'])
})

test('the shards are near equal in recorded time, not in count', () => {
    const all = files({ a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 })
    const times = { a: 100, b: 100, c: 50, d: 50, e: 50, f: 50 }
    const sum = index =>
        shardFiles(all, times, { index, total: 2 }).reduce((n, file) => n + times[file], 0)
    assert.equal(sum(1), 200)
    assert.equal(sum(2), 200)
})

test('a file with no recorded time counts its tests at the mean time of a test', () => {
    const all = files({ old: 10, new: 30, other: 10, last: 10 })
    const times = { old: 20, other: 20, last: 20 }
    assert.deepEqual(shardFiles(all, times, { index: 1, total: 2 }), ['new'])
    assert.deepEqual(shardFiles(all, times, { index: 2, total: 2 }), ['last', 'old', 'other'])
})

test('with no recorded time at all, the split is by the count of tests', () => {
    const all = files({ a: 5, b: 3, c: 2 })
    assert.deepEqual(shardFiles(all, {}, { index: 1, total: 2 }), ['a'])
})

test('reads the shard argument and gives the others back', () => {
    assert.deepEqual(shardArgument(['--shard=2/4', '--workers=2']), {
        shard: { index: 2, total: 4 },
        rest: ['--workers=2'],
    })
    assert.deepEqual(shardArgument(['--shard', '1/3', 'a.spec.ts']), {
        shard: { index: 1, total: 3 },
        rest: ['a.spec.ts'],
    })
    assert.deepEqual(shardArgument(['a.spec.ts']), { shard: undefined, rest: ['a.spec.ts'] })
    assert.throws(() => shardArgument(['--shard=5/4']), /--shard/)
})

test('counts the tests of each file in a list of Playwright', () => {
    const list = [
        'Listing tests:',
        '  [app] › tests/e2e/a.spec.ts:3:1 › one',
        '  [app] › tests/e2e/a.spec.ts:9:5 › group › two',
        '  [app] › packages/x/tests/b.spec.ts:1:1 › three',
        'Total: 3 tests in 2 files',
    ].join('\n')
    assert.deepEqual(
        filesOfList(list),
        files({ 'tests/e2e/a.spec.ts': 2, 'packages/x/tests/b.spec.ts': 1 })
    )
})

// A test that `test()` of a helper declares has the path of the helper in the list: no shard would run it
test('refuses a list with a test that is in no spec file', () => {
    const list = [
        '  [app] › tests/e2e/a.spec.ts:3:1 › one',
        '  [app] › tests/e2e/shared.ts:9:5 › two',
    ].join('\n')
    assert.throws(() => filesOfList(list, 2), /1 of 2 tests/)
})

test('refuses a log with no time, such as one of the dot reporter', () => {
    assert.throws(() => timesOfLog('····\n  4 passed (1.0s)'), /list reporter/)
})

test('adds the times of each file in a run log', () => {
    const log = [
        '  ✓   1 [app] › tests/e2e/a.spec.ts:3:1 › one (1.5s)',
        '  ✓   2 [app] › tests/e2e/a.spec.ts:9:5 › two (500ms)',
        '  ✘   3 [app] › tests/e2e/c.spec.ts:9:5 › failed (9.0s)',
        '  ✓   4 [app] › tests/e2e/b.spec.ts:1:1 › slow (1.5m)',
    ].join('\n')
    assert.deepEqual(timesOfLog(log), { 'tests/e2e/a.spec.ts': 2, 'tests/e2e/b.spec.ts': 90 })
})
