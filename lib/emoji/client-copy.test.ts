import { existsSync, globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// The build refuses a file outside `packages/` in the client of a package, and it refuses a file of core in the server
// of another package. So no one place serves both, and core has a copy for the client.
const SERVER = import.meta.dirname
const CLIENT = join(SERVER, '../../packages/core/shared/lib/emoji')
const names = globSync('*.ts', { cwd: SERVER }).filter(name => !name.endsWith('.test.ts'))

test('there are files to compare', () => {
    expect(names).toContain('normalize.ts')
})

test.each(names)('%s is the same for the server and for the client', name => {
    const read = (directory: string) => {
        const file = join(directory, name)
        return existsSync(file) ? readFileSync(file, 'utf8') : null
    }
    // Not `toBe` on the texts: a difference would print the whole table
    expect(read(CLIENT) === read(SERVER), `make both files of ${name} equal`).toBe(true)
})
