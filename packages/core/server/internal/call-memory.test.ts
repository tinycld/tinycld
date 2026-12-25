// The reader of `server/index.ts` in the table of call memory. An entry that it does not see is a part that the table
// gives to another one, so it must refuse a file that it cannot read in full.
import { importsOf } from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

test('it gives each import, in the order of the file', () => {
    const index = "import './a'\nimport './b'\nexport const hasLazyFiles = true\n"
    expect(importsOf(index)).toEqual(["import './a'", "import './b'"])
})

test.each([
    "import { a } from './a'",
    "export { a } from './a'",
    "export {\n    a,\n    b,\n} from './a'",
    "export type {\n    A,\n} from './a'",
    "export * from './a'",
    "export * as a from './a'",
])('it refuses a file with an entry that it cannot read: %s', entry => {
    expect(() => importsOf(`import './b'\n${entry}\n`)).toThrow('server/index.ts has 2 imports')
})

test('an export with no `from` imports nothing', () => {
    const index = "import './a'\nexport const from = 'from'\nexport {\n    hasLazyFiles,\n}\n"
    expect(importsOf(index)).toEqual(["import './a'"])
})
