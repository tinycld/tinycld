// A native bundle must hold one build of @tanstack/db. The alias in tsconfig.json leads the app and the Ferrobase client
// to a file, and @tanstack/react-db finds the package by its `exports`. With the package directory in the alias, native
// takes the CommonJS file for the first and the ES module for the second. Each live query then fails with "The value
// provided for alias ... is not a Collection". The web build takes the ES module for both, so no web test finds it.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE = '@tanstack/db'
const readJson = file => JSON.parse(readFileSync(join(APP_DIR, file), 'utf8'))

test('the alias of @tanstack/db names the ES module that @tanstack/react-db imports', () => {
    const [alias] = readJson('tsconfig.json').compilerOptions.paths[PACKAGE]
    const { exports } = readJson(`node_modules/${PACKAGE}/package.json`)
    const imported = join(APP_DIR, 'node_modules', PACKAGE, exports['.'].import.default)
    assert.equal(realpathSync(join(APP_DIR, `${alias}.js`)), realpathSync(imported))
})
