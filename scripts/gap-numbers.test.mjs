import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gapProblems, rowsOf } from './gap-numbers.mjs'

const rows = rowsOf(
    ['| ID | Need |', '|---|---|', '| G1 | a |', '| G20 | b, see G1 |', '| G30: c | d |'].join('\n')
)
const refused = (file, lines) =>
    gapProblems(file, lines.join('\n'), rows).map(problem => Number(problem.split(':')[1]))

test('a row is the first column of a table with the number alone', () => {
    assert.deepEqual([...rows], ['G1', 'G20'])
})

test('a comment with an interim names a gap number', () => {
    assert.deepEqual(refused('a.ts', ['// An interim: it goes later']), [1])
    assert.deepEqual(refused('a.ts', ['const a = 1 // interim']), [1])
    assert.deepEqual(refused('a.ts', ['/**', ' * The interim of the store', ' */']), [2])
    assert.deepEqual(refused('a.ts', ['const a = 1 // of G1', '// An interim']), [2])
    assert.deepEqual(refused('a.ts', ['// An interim', '', '// G1']), [1])
    assert.deepEqual(refused('a.ts', ['// An interim: the client library', '// does it (G20)']), [])
    assert.deepEqual(refused('a.ts', ['/** The interim of G1. */', 'const interim = 1']), [])
    assert.deepEqual(refused('a.md', ['An interim of a plan']), [])
})

test('each gap number has a row, in code and in documents', () => {
    assert.deepEqual(refused('a.md', ['G1 and G20', 'waits for G2', 'G30 and G2']), [2, 3, 3])
    assert.deepEqual(refused('a.ts', ["test('a case of G99', () => {})"]), [1])
    assert.deepEqual(refused('a.ts', ['const LOG1 = G1234']), [])
})
