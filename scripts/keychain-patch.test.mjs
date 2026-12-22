// Without the patch of react-native-keychain, each write of a token ends the iOS app: `getSecurityLevel` calls a method
// that only the Android module has. No test in Node and no web test can find that, so this one looks at the source that
// the native bundle takes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = join(
    resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    'node_modules/react-native-keychain'
)

test('the installed react-native-keychain asks for the security level on Android only', () => {
    const { 'react-native': entry } = JSON.parse(
        readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')
    )
    assert.match(entry, /^(\.\/)?src\/index(\.ts)?$/)
    const source = readFileSync(join(PACKAGE_DIR, 'src/index.ts'), 'utf8')
    const [, body] = source.split('export function getSecurityLevel(')
    const [guard] = body.split('return Promise.resolve(null)')
    assert.match(guard, /if \(Platform\.OS !== 'android' \|\|/)
})
