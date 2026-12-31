import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refusedLines } from './lint-rules.mjs'
import { specProblems } from './spec-rules.mjs'

const refused = lines =>
    specProblems('a.spec.ts', lines.join('\n')).map(problem => lines[problem.split(':')[1] - 1])

function check(wrong, right) {
    assert.deepEqual(refused([...wrong, ...right]), wrong)
}

test('a `goto` with another address than "/" says why the page loads', () => {
    check(
        [
            "await page.goto('/a/settings')",
            'await page.goto(url)',
            'await visitor.goto(server.url + path)',
        ],
        [
            "await page.goto('/')",
            '// full load: a link of a mail',
            'await page.goto(path)',
            "test('a', async () => {",
            '    // full load: the reload is the subject',
            '    await page.goto(url)',
            '})',
        ]
    )
})

test('a comment above a test or a function is for all of it, and one without a reason is for nothing', () => {
    check(
        ['    await page.goto(url)'],
        [
            '// full load: each link is one of a mail',
            "test('a', async () => {",
            '    await page.goto(url)',
            '})',
        ]
    )
    check(['await page.goto(url)'], [])
    assert.equal(refused(['// full load:', 'await page.goto(url)']).length, 1)
    // A comment at the top of the file is for its own statement only
    assert.equal(refused(['// full load: why', "import a from 'a'", 'page.goto(url)']).length, 1)
    // A marker of another rule does not count
    assert.equal(refused(['// raw write: why', 'await page.goto(url)']).length, 1)
})

test('an address is checked only when it is the subject', () => {
    check(
        ['await expect(page).toHaveURL(/a/)', 'await expect(page).not.toHaveURL(/a/)'],
        ['// the address is the subject: a redirect', 'await expect(page).toHaveURL(/a/)']
    )
})

test('a write with a request says why no screen does it', () => {
    check(
        [
            "await page.request.post('/api/a', { data })",
            'await request.fetch(url)',
            "await user.fetch('/api/a', { method: 'POST', body })",
            'await fetch(url, { method })',
            "await server.fetchFrom(address, '/api/a', { method: 'DELETE' })",
            'await owner.admin.update(id, patch)',
        ],
        [
            'await page.request.get(url)',
            "await user.fetch('/api/a')",
            "await fetch(url, { method: 'GET' })",
            "await user.fetch('/api/ferrobase/v1/records/query', { method: 'POST', body })",
            'await route.fetch({ url })',
            'await owner.admin.users({ limit: 1 })',
            '// raw write: no screen makes a report',
            "await user.fetch('/api/a', { method: 'POST' })",
        ]
    )
})

// A file is in an exempt list of `biome.json` only while it needs it, so a list can only get shorter
test('each spec that is exempt from a rule of the specs still has what the rule refuses', () => {
    const config = readFileSync(new URL('../biome.json', import.meta.url), 'utf8')
    const rules = JSON.parse(config).overrides.filter(({ plugins }) =>
        plugins?.some(path => /e2e-\w+\.grit/.test(path))
    )
    assert.ok(rules.length > 0)
    for (const { includes, plugins } of rules) {
        const exempt = includes.filter(path => /^!.*\.ts$/.test(path)).map(path => path.slice(1))
        // At a path that no list has, the rule reads the file
        const copies = Object.fromEntries(
            exempt.map((file, index) => [
                `tests/e2e/copy-${index}.spec.ts`,
                readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n'),
            ])
        )
        if (exempt.length === 0) continue
        const found = refusedLines(copies)
        for (const [index, file] of exempt.entries()) {
            const messages = found[`tests/e2e/copy-${index}.spec.ts`]
            assert.ok(messages.length > 0, `${file} needs no exemption from ${plugins.join(', ')}`)
        }
    }
})
