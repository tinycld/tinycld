import { shownName, singleLine } from '@tinycld/core/client/internal/lib/server-text'
import { expect, test } from 'vitest'

test.each([
    ['alice@example.com', 'alice@example.com'],
    ['alice\n\n\nSign in to bank.example.com', 'alice Sign in to bank.example.com'],
    ['alice\r\n\u2028\u2029\u0085bob', 'alice bob'],
    [`alice${'\u00a0'.repeat(50)}bob`, 'alice bob'],
    // It turns the letters after it around: "moc.live" would show as "evil.com"
    ['\u202emoc.live\u202c', 'moc.live'],
    ['\u0000\u001b\u200b\ufeff\t', ''],
    ['Zoë 山田 👩‍💻', 'Zoë 山田 👩‍💻'],
])('%j shows as %j', (text, shown) => {
    expect(singleLine(text)).toBe(shown)
})

test('a long text is cut, and no letter of two code units is cut in half', () => {
    expect(singleLine('a'.repeat(500), 10)).toBe(`${'a'.repeat(9)}…`)
    expect(singleLine('👍'.repeat(20), 10)).toBe(`${'👍'.repeat(9)}…`)
})

test('the name of a user is never empty', () => {
    expect(shownName({ name: 'Alice\nBob', email: 'a@example.com' })).toBe('Alice Bob')
    expect(shownName({ name: '\u200b', email: 'a@example.com' })).toBe('a@example.com')
    expect(shownName({ name: '', email: null })).toBe('another user')
})
