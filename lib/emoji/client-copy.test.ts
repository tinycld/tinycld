import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// The build refuses a file outside `packages/` in the client of a package, and it refuses a file of core in the server
// of another package. So no one place serves both, and core has a copy for the client.
const CLIENT = join(import.meta.dirname, '../../packages/core/lib/emoji')

test.each([
    'canonical-forms.ts',
    'normalize.ts',
    'tones.ts',
])('%s is the same for the server and for the client', name => {
    const read = (directory: string) => readFileSync(join(directory, name), 'utf8')
    // Not `toBe` on the texts: a difference would print the whole table
    expect(read(CLIENT) === read(import.meta.dirname), `make both files of ${name} equal`).toBe(
        true
    )
})
