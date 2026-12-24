import assert from 'node:assert/strict'
import { test } from 'node:test'
import { typeErrors } from './fixture-types.mjs'

const FILE = 'packages/onestub/manifest.ts'
const READ = `/tmp/app/node_modules/typescript/lib/lib.d.ts\n/tmp/app/${FILE}\n`

test('a project with its file and no error is correct', () => {
    assert.deepEqual(typeErrors(READ, FILE), [])
})

test('gives each error, and not the files', () => {
    const error = "packages/onestub/schema.ts(3,7): error TS2322: Type 'string' is not a number."
    assert.deepEqual(typeErrors(`${error}\n${READ}`, FILE), [error])
})

test('a project that does not read its file is an error', () => {
    assert.deepEqual(typeErrors('/tmp/app/other.ts\n', FILE), [`tsc did not read ${FILE}`])
})
