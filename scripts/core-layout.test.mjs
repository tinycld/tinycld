import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import {
    borderProblems,
    exportProblems,
    importsOf,
    layoutProblems,
    listedTexts,
    rowProblems,
    sideOf,
} from './core-layout.mjs'

const names = new Map([['@tinycld/red-fruit', 'fruit']])
const problems = files => borderProblems(importsOf(new Map(Object.entries(files)), names))
const importing = text => `import { x } from '${text}'`

test('the side of a file', () => {
    const sides = {
        client: ['app/a/setup.tsx', 'packages/core/client/lib/a.ts', 'packages/fruit/lib/a.ts'],
        server: [
            'packages/core/server/internal/a.ts',
            'packages/fruit/server/index.ts',
            'packages/fruit/seed.ts',
            'packages/fruit/migrations/0002_a.data.ts',
        ],
        shared: [
            'packages/core/shared/lib/a.ts',
            'packages/core/schema/shell.ts',
            'packages/fruit/schema.ts',
            'packages/fruit/shared/a.ts',
            'lib/emoji/a.ts',
        ],
        node: [
            'packages/core/client/lib/a.test.ts',
            'packages/core/e2e-helpers.ts',
            'packages/core/server-test-helpers.ts',
            'packages/core/server/ferrobase-fields.ts',
            'packages/fruit/ferrobase-rpc.ts',
            'packages/fruit/ferrobase-slots.ts',
            'packages/fruit/tests/a.spec.ts',
            'packages/fruit/vitest.config.ts',
            'tests/e2e/helpers.ts',
        ],
    }
    for (const [side, files] of Object.entries(sides)) {
        for (const file of files) assert.equal(sideOf(file), side, file)
    }
})

test('only core and the shell import an internal file of core', () => {
    const text = '@tinycld/core/client/internal/lib/a'
    const file = 'packages/core/client/internal/lib/a.ts'
    assert.deepEqual(
        problems({
            [file]: '',
            'app/index.tsx': importing(text),
            'packages/core/client/lib/b.ts': importing('../internal/lib/a'),
        }),
        []
    )
    const refused = `an internal file of another package: packages/fruit/lib/b.ts > ${file}`
    for (const form of [
        text,
        '../../core/client/internal/lib/a',
        `~/packages/core/${file.slice(14, -3)}`,
    ]) {
        assert.deepEqual(problems({ [file]: '', 'packages/fruit/lib/b.ts': importing(form) }), [
            refused,
        ])
    }
    for (const form of [
        '@tinycld/core/client/lib/../internal/lib/a',
        '@tinycld/core/client/./internal/lib/a',
        '@tinycld/core/client//internal/lib/a',
        '~/packages/fruit/../core/client/internal/lib/a',
    ]) {
        assert.deepEqual(
            problems({ [file]: '', 'packages/fruit/lib/b.ts': importing(form) }),
            [refused],
            form
        )
    }
    // No other tool refuses this one: the build removes it, and `tsc` needs the types of the internal files of core
    const ofType = { [file]: '', 'packages/fruit/lib/b.ts': `import type { X } from '${text}'` }
    assert.deepEqual(problems(ofType), [refused])
    const inTest = { [file]: '', 'packages/fruit/lib/b.test.ts': `vi.mock('${text}')` }
    assert.match(problems(inTest)[0], /^an internal file of another package/)
})

test('no path goes through node_modules to a package of the workspace', () => {
    const target = 'node_modules/@tinycld/core/client/internal/lib/a'
    for (const [file, text] of [
        ['packages/fruit/lib/b.ts', `../../../${target}`],
        ['app/index.tsx', `~/${target}`],
    ]) {
        assert.deepEqual(problems({ [file]: importing(text) }), [
            `a path through node_modules: ${file} > ${target}`,
        ])
    }
    assert.deepEqual(problems({ 'app/index.tsx': importing('../node_modules/zod/index') }), [])
})

test('client code reaches no server code, and the error has the way', () => {
    const rule = 'client code reaches server code: '
    const pure = { 'packages/fruit/server/pure.ts': '' }
    assert.deepEqual(problems({ 'app/index.tsx': importing('ferrobase:server') }), [
        `${rule}app/index.tsx > ferrobase:server`,
    ])
    assert.deepEqual(
        problems({
            ...pure,
            'packages/fruit/lib/a.ts': importing('./b'),
            'packages/fruit/lib/b.ts': "export const load = () => import('../server/pure')",
        }),
        [
            `${rule}packages/fruit/lib/a.ts > packages/fruit/lib/b.ts > packages/fruit/server/pure.ts`,
            `${rule}packages/fruit/lib/b.ts > packages/fruit/server/pure.ts`,
        ]
    )
    // The package is not in this workspace, and the name of its repo is not that of its directory
    assert.deepEqual(
        problems({
            'packages/core/client/lib/a.ts': importing('@tinycld/red-fruit/server/a?optional'),
        }),
        [`${rule}packages/core/client/lib/a.ts > packages/fruit/server/a`]
    )
})

test('a client file with a web and a native version has a check for each', () => {
    const files = {
        'app/index.tsx': importing('@tinycld/core/client/lib/a'),
        'packages/core/client/lib/a.web.ts': '',
        'packages/core/client/lib/a.native.ts': importing('ferrobase:server'),
    }
    assert.match(problems(files)[0], /app\/index\.tsx > .*a\.native\.ts > ferrobase:server/)
})

test('the types of server functions reach the client only through the generated file', () => {
    const files = {
        'packages/fruit/server/rpc.ts': importing('ferrobase:server'),
        'packages/fruit/ferrobase-rpc.ts': "import type { list } from './server/rpc'",
        'packages/fruit/lib/a.ts': "import type { Rpc } from '../ferrobase-rpc'",
    }
    assert.deepEqual(problems(files), [])
    const direct = "import type { list } from '../server/rpc'"
    assert.match(
        problems({ ...files, 'packages/fruit/lib/a.ts': direct })[0],
        /^client code reaches/
    )
})

test('server code reaches no client file and no view module', () => {
    const rule = 'server code reaches client code: '
    for (const text of [
        'react',
        'react-native',
        'one',
        '@tanstack/react-query',
        '@ferrobase/client/react',
    ]) {
        assert.deepEqual(problems({ 'packages/fruit/server/index.ts': importing(text) }), [
            `${rule}packages/fruit/server/index.ts > ${text}`,
        ])
    }
    const files = {
        'packages/fruit/lib/pure.ts': '',
        'packages/fruit/server/a.ts': importing('../lib/pure'),
        'packages/fruit/seed.ts': importing('./server/a'),
    }
    assert.deepEqual(problems(files), [
        `${rule}packages/fruit/server/a.ts > packages/fruit/lib/pure.ts`,
        `${rule}packages/fruit/seed.ts > packages/fruit/server/a.ts > packages/fruit/lib/pure.ts`,
    ])
})

test('shared code reaches neither side, and both sides reach it', () => {
    const file = 'packages/core/shared/lib/a.ts'
    const refused = {
        react: 'client code: react',
        'react-native': 'client code: react-native',
        one: 'client code: one',
        '../../client/lib/b': 'client code: packages/core/client/lib/b.ts',
        '../../server/b': 'server code: packages/core/server/b.ts',
        'ferrobase:server': 'server code: ferrobase:server',
        'node:fs': 'a module of Node: node:fs',
        fs: 'a module of Node: fs',
        'fs/promises': 'a module of Node: fs/promises',
    }
    const others = { 'packages/core/client/lib/b.ts': '', 'packages/core/server/b.ts': '' }
    for (const [text, end] of Object.entries(refused)) {
        const [what, target] = end.split(': ')
        assert.deepEqual(problems({ ...others, [file]: importing(text) }), [
            `shared code reaches ${what}: ${file} > ${target}`,
        ])
    }
    const users = {
        'packages/core/client/lib/b.ts': importing('../../shared/lib/a'),
        'packages/core/server/b.ts': importing('@tinycld/core/shared/lib/a'),
        'packages/fruit/server/b.ts': importing('@tinycld/core/shared/lib/a'),
    }
    assert.deepEqual(problems({ ...users, [file]: importing('zod') }), [])
})

test('server code of core imports shared/ only by the name of core', () => {
    const shared = { 'packages/core/shared/lib/a.ts': '', 'packages/core/shared/internal/b.ts': '' }
    const rule = 'server code imports shared/ with no @tinycld/core/shared/'
    for (const [file, text] of [
        ['packages/core/server/a.ts', '../shared/lib/a'],
        ['packages/core/server/internal/a.ts', '../../shared/internal/b'],
        ['packages/core/server/internal/a.ts', '~/packages/core/shared/lib/a'],
        ['packages/core/server/a.ts', '@tinycld/core/client/../shared/lib/a'],
        ['packages/core/seed.ts', './shared/lib/a'],
    ]) {
        assert.deepEqual(problems({ ...shared, [file]: importing(text) }), [
            `${rule}: ${file} > ${text}`,
        ])
    }
    assert.deepEqual(
        problems({
            ...shared,
            'packages/core/server/a.ts': importing('@tinycld/core/shared/lib/a'),
            'packages/core/server/internal/b.ts': importing('@tinycld/core/shared/internal/b'),
            'packages/core/client/lib/a.ts': importing('../../shared/lib/a'),
            // A feature has the rules of its own repo
            'packages/fruit/shared/a.ts': '',
            'packages/fruit/server/index.ts': importing('../shared/a'),
        }),
        []
    )
})

test('shared and server code of core import only the packages of the list', () => {
    const refused = (file, text) => [`a package that is not in PACKAGES: ${file} > ${text}`]
    const shared = 'packages/core/shared/lib/a.ts'
    const server = 'packages/core/server/internal/fruit/a.ts'
    for (const text of ['expo-localization', 'date-fns', 'zod-form-data']) {
        assert.deepEqual(problems({ [shared]: importing(text) }), refused(shared, text))
    }
    for (const text of ['uniwind', 'zustand', '@expo/ui', 'moti']) {
        assert.deepEqual(problems({ [server]: importing(text) }), refused(server, text))
    }
    const seed = 'packages/core/seed.ts'
    assert.deepEqual(problems({ [seed]: importing('zustand') }), refused(seed, 'zustand'))
    assert.deepEqual(
        problems({
            [shared]: importing('zod/v4'),
            [server]: `${importing('ferrobase:server')}\n${importing('zod')}`,
            [seed]: importing('@ferrobase/client/seed'),
            'packages/core/server/internal/fruit/b.ts': `${importing('@ferrobase/client/filter')}
                import type { InferRow } from '@ferrobase/client/schema'`,
            // Only Node loads these
            'packages/core/server/internal/test-files.ts': importing('vitest'),
            'packages/core/server/lib/load-env.ts': importing('node:fs'),
            // A feature decides which packages its server code has
            'packages/fruit/server/index.ts': importing('date-fns'),
            'packages/fruit/shared/a.ts': importing('date-fns'),
        }),
        []
    )
})

test('the list of packages also holds for the root lib/ when core reaches it', () => {
    const server = 'packages/core/server/internal/fruit/a.ts'
    const files = {
        [server]: importing('~/lib/fruit/a'),
        'lib/fruit/a.ts': importing('./b'),
        'lib/fruit/b.ts': importing('zustand'),
    }
    const way = `${server} > lib/fruit/a.ts > lib/fruit/b.ts > zustand`
    assert.deepEqual(problems(files), [`a package that is not in PACKAGES: ${way}`])
    // A feature decides which packages its server code has
    const feature = { ...files, [server]: '', 'packages/fruit/server/index.ts': files[server] }
    assert.deepEqual(problems(feature), [])
    // The other file of core has the error, and not each file that reaches it
    const inCore = { ...files, 'packages/core/server/index.ts': importing('./internal/fruit/a') }
    assert.equal(problems(inCore).length, 1)
})

test('a global of a browser or of Node is a lint error in the shared code of core', t => {
    const globals = ['window', 'document', 'navigator', 'localStorage', 'process', 'Buffer']
    const lines = [...globals, 'sessionStorage', 'location', 'fetch'].map(
        (name, index) => `export const v${index} = () => ${name}`
    )
    const refused = refusedBy('noRestrictedGlobals', t, {
        'packages/core/shared/lib/a.ts': lines.join('\n'),
        'packages/core/shared/lib/a.test.ts': lines.join('\n'),
        'packages/core/client/lib/a.ts': lines[0],
    })
    assert.deepEqual(
        refused,
        lines.map((_, index) => `packages/core/shared/lib/a.ts:${index + 1}`)
    )
})

test('a form hook of the library is a lint error outside of the form kit', t => {
    const line = name => `export { ${name} } from 'react-hook-form'`
    const hooks = ['Controller', 'useController', 'useForm']
    const refused = refusedBy('noRestrictedImports', t, {
        'packages/core/client/ui/form/use-form.ts': hooks.map(line).join('\n'),
        'packages/core/client/components/a.ts': [...hooks, 'useWatch'].map(line).join('\n'),
        'packages/fruit/screens/a.tsx': line('useForm'),
    })
    assert.deepEqual(refused, [
        ...hooks.map((_, index) => `packages/core/client/components/a.ts:${index + 1}`),
        'packages/fruit/screens/a.tsx:1',
    ])
})

/** The lines of `files` that a rule of the Biome configuration of the app refuses. */
function refusedBy(rule, t, files) {
    const app = resolve(import.meta.dirname, '..')
    const dir = appWith(t, files)
    cpSync(join(app, 'biome.json'), join(dir, 'biome.json'))
    cpSync(join(app, 'biome-plugins'), join(dir, 'biome-plugins'), { recursive: true })
    const biome = join(app, 'node_modules/.bin/biome')
    const args = ['lint', '--max-diagnostics=none', '--reporter=github']
    const { stdout } = spawnSync(biome, args, { cwd: dir, encoding: 'utf8' })
    const refused = stdout.matchAll(new RegExp(`${rule},file=([^,]+),line=(\\d+),`, 'g'))
    return [...refused].map(([, file, line]) => `${file}:${line}`).sort()
}

test('a public server module of core does not reach ferrobase:server', () => {
    const files = {
        'packages/core/server/index.ts': importing('./internal/hooks'),
        'packages/core/server/internal/hooks.ts': importing('ferrobase:server'),
        'packages/core/server/audit.ts': importing('./internal/hooks'),
    }
    assert.deepEqual(problems(files), [
        'a public server module reaches ferrobase:server: packages/core/server/audit.ts > ' +
            'packages/core/server/internal/hooks.ts > ferrobase:server',
    ])
})

test('a public server module of core may import the types of ferrobase:server', () => {
    const file = 'packages/core/server/fruit/a.ts'
    for (const source of [
        "import type { RouteContext } from 'ferrobase:server'",
        "export type { RouteContext } from 'ferrobase:server'",
        "type Context = import('ferrobase:server').RouteContext",
    ]) {
        assert.deepEqual(problems({ [file]: source }), [], source)
    }
    for (const source of [
        "import { db } from 'ferrobase:server'",
        "import { db, type RouteContext } from 'ferrobase:server'",
        // The import stays in the build, with no name
        "import { type RouteContext } from 'ferrobase:server'",
        "import type { RouteContext } from 'ferrobase:server'\nimport 'ferrobase:server'",
    ]) {
        const refused = `a public server module reaches ferrobase:server: ${file} > ferrobase:server`
        assert.deepEqual(problems({ [file]: source }), [refused], source)
    }
    // For the client, a type of the server is still an error
    const client = { 'app/index.tsx': "import type { RouteContext } from 'ferrobase:server'" }
    assert.equal(problems(client).length, 1)
})

const LIST = 'packages/core/exports/base.txt'
const problemsOf = (paths, texts, other = []) =>
    exportProblems(
        paths.map(path => `packages/core/${path}`),
        new Map([
            [LIST, texts.map(text => `@tinycld/core/${text}`)],
            ['other.txt', other.map(text => `@tinycld/core/${text}`)],
        ])
    )

test('a file of core is in a list, in internal/, or at a path that needs no list', () => {
    const free = [
        'manifest.ts',
        'migrations/0001_init.sql',
        'e2e-helpers.ts',
        'server-test-helpers.ts',
        'exports/base.txt',
        'server/index.ts',
        'server/ferrobase-env.d.ts',
        'client/ui/new/Part.tsx',
        'client/internal/lib/a.ts',
        'client/lib/a.test.ts',
    ]
    assert.deepEqual(problemsOf(free, []), [])
    const listed = ['client/lib/a.web.ts', 'client/lib/a.native.ts', 'client/lib/b/index.ts']
    assert.deepEqual(problemsOf(listed, ['client/lib/a', 'client/lib/b']), [])
    assert.deepEqual(problemsOf(['client/lib/new.ts', 'lib/old.ts'], []), [
        `packages/core/client/lib/new.ts is in no list of packages/core/exports/ and not in internal/`,
        'packages/core/lib/old.ts is not in client/, server/ or shared/',
    ])
})

test('a list names files that exist, no internal one, and each one time', () => {
    const paths = ['client/lib/a.ts', 'client/internal/lib/b.ts']
    assert.deepEqual(
        problemsOf(
            paths,
            ['client/lib/a', 'client/internal/lib/b', 'client/lib/gone'],
            ['client/lib/a']
        ),
        [
            `${LIST}: @tinycld/core/client/internal/lib/b is internal`,
            `${LIST}: @tinycld/core/client/lib/gone names no file`,
            `other.txt: @tinycld/core/client/lib/a is also in ${LIST}`,
        ]
    )
    assert.deepEqual(listedTexts('# x\n\n@x/a @x/b\n@x/c\n'), ['@x/a', '@x/c'])
})

/** A temporary directory that has `files`. */
function appWith(t, files) {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-layout-test-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    for (const [file, source] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(join(dir, file), source)
    }
    return dir
}

/** The problems of a small app directory that has `files` and what each app has. */
function problemsInApp(t, files = {}) {
    const base = {
        'docs/v1/core-layout.md': '| `lib/a.ts` | `client/internal/a.ts` | |\n',
        'scripts/import-texts-testing.txt': '',
        'packages/core/client/internal/a.ts': '',
        'packages/fruit/package.json': '{ "name": "@tinycld/red-fruit" }',
    }
    return layoutProblems(appWith(t, { ...base, ...files }))
}

test('an app directory with no problem', t => {
    assert.deepEqual(problemsInApp(t), [])
})

test('the rules hold in each kind of source file', t => {
    const internal = importing('@tinycld/core/client/internal/a')
    const refused = 'an internal file of another package: packages/fruit/lib/b'
    for (const end of ['js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'ts', 'tsx']) {
        assert.deepEqual(problemsInApp(t, { [`packages/fruit/lib/b.${end}`]: internal }), [
            `${refused}.${end} > packages/core/client/internal/a.ts`,
        ])
    }
    assert.deepEqual(problemsInApp(t, { 'app/b.mjs': importing('ferrobase:server') }), [
        'client code reaches server code: app/b.mjs > ferrobase:server',
    ])
    const required = { 'app/b.cjs': "require('ferrobase:server')" }
    assert.equal(problemsInApp(t, required).length, 1)
    // A test runs in Node, so it can import both sides
    assert.deepEqual(problemsInApp(t, { 'app/b.test.mjs': importing('ferrobase:server') }), [])
})

const HELPER = 'const { group_members } = ferrobaseTables\n'
const refusedRead = file =>
    `${file} reads group_members of ferrobaseTables: use throughGroup of schema/through-group.ts`

test('only the helper reads group_members of ferrobaseTables, and a feature has the helper of core', t => {
    const core = { 'packages/core/schema/through-group.ts': HELPER }
    const good = {
        ...core,
        'packages/fruit/schema/through-group.ts': HELPER,
        'packages/fruit/schema.ts': 'throughGroup(row.group_id)\n',
        // The client reads the rows by another name, and a test is in no schema
        'packages/fruit/hooks/members.ts': 'ferrobaseSchema.group_members\n',
        'packages/fruit/server/a.test.ts': 'ferrobaseTables.group_members\n',
    }
    assert.deepEqual(problemsInApp(t, good), [])
    const bad = {
        ...core,
        'packages/fruit/schema.ts': HELPER,
        'packages/fruit/schema/through-group.ts': 'ferrobaseTables.group_members\n',
    }
    assert.deepEqual(problemsInApp(t, bad), [
        refusedRead('packages/fruit/schema.ts'),
        'packages/fruit/schema/through-group.ts is not the same as packages/core/schema/through-group.ts',
    ])
})

test('a text that looks like a comment does not hide a read of group_members', t => {
    const read = 'exists(ferrobaseTables.group_members, member => member)\n'
    const texts = {
        'packages/fruit/schema.ts': `file({ types: ['image/*'] })\n${read}/** The rows. */\n`,
        'packages/fruit/schema/a.ts': `const url = 'https://x'; ${read}`,
    }
    assert.deepEqual(problemsInApp(t, texts), Object.keys(texts).sort().map(refusedRead))
})

test('a rule helper outside of the schema does not read group_members', t => {
    const file = 'packages/fruit/shared/access.ts'
    assert.deepEqual(problemsInApp(t, { [file]: HELPER }), [refusedRead(file)])
})

const SOURCE = 'packages/basket/schema/rules.ts'
const COPY = 'packages/fruit/schema/basket-rules.ts'
const DECLARED = '// copy-of: @tinycld/basket/schema/rules.ts'
const RULES = `${DECLARED}\nexport const rules = 1\n`
const basket = { 'packages/basket/package.json': '{ "name": "@tinycld/basket" }' }

test('a copied file is the same as its source, byte for byte', t => {
    const same = { ...basket, [SOURCE]: RULES, [COPY]: RULES }
    assert.deepEqual(problemsInApp(t, same), [])
    for (const text of [`${RULES}\n`, `${DECLARED}\nexport const rules = 2\n`]) {
        assert.deepEqual(problemsInApp(t, { ...same, [COPY]: text }), [
            `${COPY} is not the same as ${SOURCE}: copy the source again`,
        ])
    }
})

test('the source of a copy is there and names itself in its first line', t => {
    assert.deepEqual(problemsInApp(t, { ...basket, [COPY]: RULES }), [
        `${COPY} is a copy of ${SOURCE}, which is not there`,
    ])
    for (const source of ['export const rules = 1\n', `\n${RULES}`]) {
        assert.deepEqual(problemsInApp(t, { ...basket, [SOURCE]: source, [COPY]: RULES }), [
            `${COPY} is a copy of ${SOURCE}, whose first line is not "${DECLARED}"`,
        ])
    }
})

test('a copy whose source package is not here has no check', t => {
    assert.deepEqual(problemsInApp(t, { [COPY]: RULES }), [])
})

test('the source package of a copy has its npm name, also when its directory has another one', t => {
    const line = '// copy-of: @tinycld/red-fruit/schema/rules.ts\n'
    const files = { 'packages/fruit/schema/rules.ts': line, ...basket }
    const copy = 'packages/basket/schema/rules.ts'
    assert.deepEqual(problemsInApp(t, { ...files, [copy]: line }), [])
    assert.deepEqual(problemsInApp(t, { ...files, [copy]: `${line}\n` }), [
        `${copy} is not the same as packages/fruit/schema/rules.ts: copy the source again`,
    ])
})

test('the source of a copy can have an npm name of each scope, or of none', t => {
    for (const name of ['@acme/basket', 'acme-basket']) {
        const line = `// copy-of: ${name}/schema/rules.ts\n`
        const files = {
            'packages/basket/package.json': `{ "name": "${name}" }`,
            [SOURCE]: line,
            [COPY]: line,
        }
        assert.deepEqual(problemsInApp(t, files), [])
        assert.deepEqual(problemsInApp(t, { ...files, [COPY]: `${line}\n` }), [
            `${COPY} is not the same as ${SOURCE}: copy the source again`,
        ])
    }
})

test('the directory of a package does not give it an npm name', t => {
    const files = {
        'packages/basket/package.json': '{ "name": "@acme/basket" }',
        [SOURCE]: RULES,
        [COPY]: `${RULES}\n`,
    }
    assert.deepEqual(problemsInApp(t, files), [])
})

test('only the first line declares a copy, and a wrong declaration is a problem', t => {
    const later = `export const a = 1\n${DECLARED}\n`
    assert.deepEqual(problemsInApp(t, { ...basket, [SOURCE]: RULES, [COPY]: later }), [])
    for (const line of [
        '// copy-of: ./schema/rules.ts',
        '// copy-of: @tinycld/basket',
        `${DECLARED} (old)`,
    ]) {
        assert.deepEqual(problemsInApp(t, { [COPY]: `${line}\n` }), [
            `${COPY}: the first line is not "// copy-of: <npm name>/<path>"`,
        ])
    }
})

test('only the temporary files of prove-imports.mjs have no check', t => {
    const source = importing('ferrobase:server')
    const temporary = {
        'app/import-proof.tsx': source,
        'tests/e2e/import-proof-12.spec.ts': importing('@tinycld/core/client/internal/gone'),
        // A test of core can use the internal files of core, and not those of another package
        'packages/core/server/import-proof-3.test.ts': importing(
            '@tinycld/fruit/client/internal/gone'
        ),
    }
    assert.deepEqual(problemsInApp(t, temporary), [])
    for (const file of [
        'app/import-proof-of-payment.tsx',
        'app/a/import-proof.tsx',
        'packages/fruit/lib/import-proof.ts',
        'packages/fruit/import-proof/a.ts',
    ]) {
        assert.deepEqual(problemsInApp(t, { [file]: source }), [
            `client code reaches server code: ${file} > ferrobase:server`,
        ])
    }
})

test('the text of a JavaScript file also names its TypeScript file', t => {
    const chain = (text, file) =>
        problemsInApp(t, {
            'app/index.tsx': importing(text),
            [file]: importing('ferrobase:server'),
        })
    for (const [text, file] of [
        ['./a.js', 'app/a.js'],
        ['./a.js', 'app/a.ts'],
        ['./a.js', 'app/a.tsx'],
        ['./a.jsx', 'app/a.tsx'],
        ['./a.mjs', 'app/a.mts'],
        ['./a.cjs', 'app/a.cts'],
        ['./a', 'app/a.mjs'],
        ['./a', 'app/a/index.js'],
    ]) {
        const way = `client code reaches server code: app/index.tsx > ${file} > ferrobase:server`
        assert.ok(chain(text, file).includes(way), `${text} names ${file}`)
    }
})

test('no text is missing and mapped, or missing in two files, and each file names its lane', t => {
    const files = {
        'packages/core/exports/base.txt':
            '@tinycld/core/client/lib/a\n@tinycld/core/client/lib/b  @tinycld/core/lib/old\n',
        'packages/core/client/lib/a.ts': '',
        'packages/core/client/lib/b.ts': '',
        'scripts/import-texts-missing/org.txt': '# Lane 1a\n@tinycld/core/lib/c\n',
    }
    assert.deepEqual(problemsInApp(t, files), [])
    const forms = 'scripts/import-texts-missing/forms.txt'
    const withForms = content => problemsInApp(t, { ...files, [forms]: content })
    assert.deepEqual(
        withForms('# Lane 1b\n@tinycld/core/lib/a\n@tinycld/core/lib/old\n@tinycld/core/lib/d\n'),
        [
            `${forms}: @tinycld/core/lib/a is not missing: packages/core/exports/base.txt has it`,
            `${forms}: @tinycld/core/lib/old is not missing: packages/core/exports/base.txt has it`,
        ]
    )
    assert.deepEqual(withForms('# Lane 1b\n@tinycld/core/lib/c\n'), [
        `scripts/import-texts-missing/org.txt: @tinycld/core/lib/c is also in ${forms}`,
    ])
    assert.deepEqual(withForms('@tinycld/core/lib/d\n'), [
        `${forms}: The first line does not name the lane`,
    ])
})

test('each new path of the table names a file', () => {
    const table =
        '| Old | New |\n|---|---|\n| `lib/a.ts` | `client/lib/a.ts` | |\n| `lib/b.ts` | `client/lib/b.ts` | |\n'
    assert.deepEqual(
        rowProblems(table, path => path.endsWith('a.ts')),
        ['docs/v1/core-layout.md: client/lib/b.ts names no file. Correct the row, or remove it']
    )
    assert.deepEqual(
        rowProblems('no table', () => true),
        ['docs/v1/core-layout.md has no row']
    )
})
