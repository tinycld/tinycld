import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findReferences, report, trackedFiles } from './core-isolation.mjs'

const packages = [{ name: 'fruit', collections: ['apples'] }]
const rules = (text, path = 'app/x.ts') =>
    findReferences({ files: [{ path, text }], packages }).map(r => r.rule)

test('finds each way to name a package', () => {
    assert.deepEqual(rules(`fetch('/api/fruit/list')`), ['route'])
    assert.deepEqual(rules(`import x from '@tinycld/fruit/ui/x'`), ['import'])
    assert.deepEqual(rules(`usePackage('fruit')`), ['package'])
    assert.deepEqual(rules(`'fruit/apples'`), ['collection'])
})

test('ignores comments and identifiers', () => {
    assert.deepEqual(rules(`// the fruit package`), [])
    assert.deepEqual(rules(`/* usePackage('fruit') */`), [])
    assert.deepEqual(rules(`const fruit = 1`), [])
    assert.deepEqual(rules(`const a = 'https://x' // usePackage('fruit')`), [])
})

test('finds routes in other forms', () => {
    assert.deepEqual(rules(`fetch(\`\${origin}/api/fruit/list/\${id}\`)`), ['route'])
    assert.deepEqual(rules(`navigate('/a/fruit')`), ['route'])
    assert.deepEqual(rules(`navigate('/p/fruit/share')`), ['route'])
    assert.deepEqual(rules(`const dav = '/fruit/'`), ['route'])
    assert.deepEqual(rules(`fetch('/api/fruitless/list')`), [])
})

test('finds imports in other forms', () => {
    assert.deepEqual(rules(`await import('@tinycld/fruit')`), ['import'])
    assert.deepEqual(rules(`import x from '../../../packages/fruit/ui/x'`), ['import'])
    assert.deepEqual(rules(`import x from '@tinycld/fruitless'`), [])
})

test('finds a bare name where it selects a package', () => {
    assert.deepEqual(rules(`installedSlugs.has('fruit')`), ['package'])
    assert.deepEqual(rules(`const ok = item.slug === 'fruit'`), ['package'])
    assert.deepEqual(rules(`const ok = ['fruit'].includes(slug)`), ['package'])
    assert.deepEqual(rules(`const a = { package: 'fruit' }`), ['package'])
    assert.deepEqual(rules(`const packageNames = new Set(['fruit'])`), ['package'])
    assert.deepEqual(rules(`switch (slug) { case 'fruit': break }`), ['package'])
    assert.deepEqual(rules(`const a = <Panel slug="fruit" />`, 'app/x.tsx'), ['package'])
    assert.deepEqual(rules(`const scope = 'fruit:read'`), ['package'])
})

// A package can have the name of a common word, such as `text`
test('ignores a bare name that does not select a package', () => {
    assert.deepEqual(rules(`const a = { type: 'fruit' }`), [])
    assert.deepEqual(rules(`if (kind === 'fruit') run()`), [])
    assert.deepEqual(rules(`usePackageField({ type: 'fruit' })`), [])
})

const two = [
    { name: 'fruit', collections: ['apples'] },
    { name: 'veg', collections: [] },
]
const both = (text, path = 'app/x.ts') =>
    findReferences({ files: [{ path, text }], packages: two }).map(r => r.rule)

test('looks past a comparison or a case for the code that selects a package', () => {
    assert.deepEqual(rules(`packages.find(p => p.name === 'fruit')`), ['package'])
    assert.deepEqual(rules(`usePackages().some(({ name }) => name === 'fruit')`), ['package'])
    assert.deepEqual(rules(`packages.map(p => { switch (p.name) { case 'fruit': return 1 } })`), [
        'package',
    ])
})

test('finds two or more package names in one group', () => {
    const found = ['package', 'package']
    assert.deepEqual(both(`const ORDER = ['fruit', 'veg']`), found)
    assert.deepEqual(both(`const ICONS = { fruit: Apple, veg: Leaf }`), found)
    assert.deepEqual(both(`const ICONS = { 'fruit': Apple, 'veg': Leaf }`), found)
    assert.deepEqual(both(`const ORDER = new Map([['fruit', 1], ['veg', 2]])`), found)
    assert.deepEqual(both(`const ORDER = new Set(['fruit', 'veg'])`), found)
})

test('finds a path with a package name as a segment', () => {
    assert.deepEqual(rules(`const to = 'a/fruit'`), ['route'])
    assert.deepEqual(rules(`const to = '/a/' + 'fruit'`), ['route'])
    assert.deepEqual(rules(`const to = origin + '/p/' + 'fruit'`), ['route'])
    assert.deepEqual(rules(`const to = \`\${base}/fruit/x\``), ['route'])
    assert.deepEqual(rules(`import x from '../../fruit/lib/x'`), ['import'])
})

test('finds a name that a call of a registry gets', () => {
    assert.deepEqual(rules(`installed.has('fruit')`), ['package'])
    assert.deepEqual(rules(`useRegistry('fruit')`), ['package'])
    assert.deepEqual(rules(`packageRegistry.includes('fruit')`), ['package'])
})

// The known gaps: nothing near the name says that it is a package
test('cannot tell a bare name from a common word', () => {
    assert.deepEqual(rules(`const ok = p.name === 'fruit'`), [])
    assert.deepEqual(rules(`const ok = name === 'fruit'`), [])
    assert.deepEqual(rules(`switch (name) { case 'fruit': break }`), [])
    assert.deepEqual(rules(`new Map([['fruit', 1]])`), [])
})

test('keeps the common uses of a word that is a package name', () => {
    assert.deepEqual(both(`const a = { type: 'fruit' }`), [])
    assert.deepEqual(both(`useThemeColor('fruit')`), [])
    assert.deepEqual(both(`const type = 'fruit/plain'`), [])
    assert.deepEqual(both(`const ok = node.type.name === 'fruit'`), [])
    assert.deepEqual(both(`const a = <View className="fruit:center" />`, 'app/x.tsx'), [])
    assert.deepEqual(both(`const id = 'fruit:getting-started'`), [])
    assert.deepEqual(both(`const a = { fruit: 1, other: 2 }`), [])
    assert.deepEqual(both(`const a = { fruit, veg }`), [])
    assert.deepEqual(both(`const a = ['fruit', 'fruit']`), [])
})

test('finds a list of scopes', () => {
    assert.deepEqual(rules(`const scope = 'fruit:write'`), ['package'])
    assert.deepEqual(rules(`const scope = 'fruit:read fruit:write'`), ['package'])
})

test('finds a collection in other forms', () => {
    assert.deepEqual(rules(`const rule = 'fruit/apples.owner'`), ['collection'])
    assert.deepEqual(rules(`const a = \`fruit/apples:\${id}\``), ['collection'])
    assert.deepEqual(rules(`const a = 'fruit/applesauce'`), [])
})

test('gives the file and the line', () => {
    const files = [{ path: 'lib/a.json', text: '{\n    "from": "fruit/apples"\n}\n' }]
    assert.deepEqual(findReferences({ files, packages }), [
        { file: 'lib/a.json', line: 2, rule: 'collection' },
    ])
})

test('finds a path in a stylesheet, with its line', () => {
    const text = `/* the fruit package:\n   "./packages/fruit" */\n@source not "./docs";\n@source "./packages/fruit";\n.fruit { content: 'fruit'; }\n`
    assert.deepEqual(findReferences({ files: [{ path: 'global.css', text }], packages }), [
        { file: 'global.css', line: 4, rule: 'import' },
    ])
})

test('finds a package in package.json', () => {
    assert.deepEqual(rules(`{ "dependencies": { "@tinycld/fruit": "1.0.0" } }`, 'package.json'), [
        'import',
    ])
    const script = `{ "scripts": { "x": "vitest run packages/fruit" } }`
    assert.deepEqual(rules(script, 'package.json'), ['import'])
})

test('reads the shell, the tests and the config files of the root, but not the scripts', () => {
    const paths = trackedFiles().map(({ path }) => path)
    for (const path of [
        'app/_layout.tsx',
        'tests/e2e/harness/test.ts',
        'biome.json',
        'global.css',
        'package.json',
        'playwright.config.ts',
        'react-native.config.cjs',
        'tsconfig.json',
        'vite.config.ts',
        'vitest.config.ts',
    ]) {
        assert.ok(paths.includes(path), path)
    }
    assert.equal(
        paths.some(path => path.startsWith('scripts/')),
        false
    )
})

test('fails when a package is present and there is no file to read', () => {
    assert.equal(report({ files: [], packages }).ok, false)
    const clean = [{ path: 'app/x.ts', text: 'export {}' }]
    assert.deepEqual(report({ files: clean, packages }), {
        ok: true,
        lines: ['0 reference(s): 1 package(s), 1 file(s)'],
    })
    const named = [{ path: 'app/x.ts', text: `usePackage('fruit')` }]
    assert.equal(report({ files: named, packages }).ok, false)
})

test('says that it did nothing when no feature is present', () => {
    const { ok, lines } = report({ files: [], packages: [] })
    assert.equal(ok, true)
    assert.match(lines[0], /^skipped core isolation: no feature package/)
})

test('finds nothing with no package', () => {
    const files = [{ path: 'app/x.ts', text: `fetch('/api/fruit/list')` }]
    assert.deepEqual(findReferences({ files, packages: [] }), [])
})
