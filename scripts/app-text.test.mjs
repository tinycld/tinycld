import assert from 'node:assert/strict'
import { test } from 'node:test'
import { requiredPeers, textProblems } from './app-text.mjs'

const around = {
    topics: { core: ['groups'], widgets: ['orders'] },
    permitted: ['widgets', 'core', 'parts'],
}
const refused = (file, lines) =>
    textProblems(file, lines.join('\n'), around).map(problem => Number(problem.split(':')[1]))

test('a word for something outside the repo', () => {
    const lines = ['a tenant of the server', 'our SaaS plan', 'the router gives the params']
    assert.deepEqual(refused('packages/widgets/client/a.ts', lines), [1, 2])
    assert.deepEqual(refused('packages/widgets/help/orders.md', lines), [1, 2, 3])
    assert.deepEqual(refused('packages/widgets/help/orders.md', ['a key of OpenRouter']), [])
})

test('a link names a topic of the package, of core or of a required peer', () => {
    const wrong = [
        "openHelp('core:nothing')",
        '<HelpIcon topic="widgets:nothing" />',
        '[see](help://mail:inbox)',
    ]
    for (const form of [
        'help="core:nothing"',
        'helpTopic="core:nothing"',
        "topic={'core:nothing'}",
        "helpTopic: 'core:nothing',",
    ])
        assert.deepEqual(refused('packages/widgets/client/a.tsx', [form]), [1], form)
    assert.deepEqual(refused('packages/widgets/client/a.ts', ['openHelp(', "'core:no')"]), [2])
    assert.deepEqual(
        refused('packages/widgets/client/a.ts', ['useRouter() // the tenant of it']),
        [1]
    )
    const right = [
        "openHelp('core:groups')",
        '<HelpIcon topic="widgets:orders" />',
        '[see](help://parts:stock)',
        'openHelp(id)',
        '<HelpTopicView topic={topic} />',
    ]
    assert.deepEqual(refused('packages/widgets/client/a.tsx', [...wrong, ...right]), [1, 2, 3])
    assert.deepEqual(refused('packages/widgets/client/a.test.tsx', wrong), [])
})

test('a help topic has no example host for the server and no key name of one system', () => {
    const lines = [
        'Set the IMAP server to mail.example.com.',
        'Type the address of your website, such as https://example.com.',
        'Press Ctrl+B.',
        'Press ⌘B. The glyph is `Ctrl` elsewhere.',
    ]
    assert.deepEqual(refused('packages/widgets/help/orders.md', lines), [1, 3])
})

test('an optional peer can be absent', () => {
    const manifest = `peerVersions: { core: '^1.0.0', parts: '^1', 'stock-room': '^1' },
    optionalPeers: ['stock-room'],`
    assert.deepEqual(requiredPeers(manifest), ['core', 'parts'])
})
