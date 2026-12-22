import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findReferences } from './core-isolation.mjs'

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

test('finds nothing with no package', () => {
    const files = [{ path: 'app/x.ts', text: `fetch('/api/fruit/list')` }]
    assert.deepEqual(findReferences({ files, packages: [] }), [])
})
