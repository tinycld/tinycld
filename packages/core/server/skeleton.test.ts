import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'

const app = resolve(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')

test('Ferrobase takes the package core', () => {
    const list = execFileSync(binary, ['package', 'check', '--app', app, '--json'], {
        encoding: 'utf8',
    })
    expect(JSON.stringify(JSON.parse(list))).toContain('"core"')
})
