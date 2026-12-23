import { deriveUsername, isValidUsername } from '@tinycld/core/shared/lib/usernames'
import { expect, test } from 'vitest'

test.each([
    ['foo@bar.com', 'foo'],
    ['Alice.Smith+x@example.com', 'alicesmithx'],
    ['alice123@x.com', 'alice123'],
    ['UPPER@example.com', 'upper'],
    ['under_score-dash@x.com', 'under_score-dash'],
    ['noemail', 'noemail'],
    ['ab@x.com', 'ab'],
    // The first character is a letter or a digit
    ['_foo@example.com', 'foo'],
    ['-_9lives@example.com', '9lives'],
    // Nothing is left, or less than 2 characters
    ['', 'user'],
    ['@example.com', 'user'],
    ['___@example.com', 'user'],
    ['...@example.com', 'user'],
    ['😀@example.com', 'user'],
    ['a@example.com', 'user'],
    ['-a@example.com', 'user'],
    [`${'a'.repeat(40)}@example.com`, 'a'.repeat(32)],
])('deriveUsername(%j) is %j', (email, expected) => {
    expect(deriveUsername(email)).toBe(expected)
})

test('each username from an email is valid', () => {
    const parts = ['', 'a', 'B', '7', '.', '_', '-', '+', '@', ' ', '\n', 'é', 'İ', '😀', '\ud83d']
    const emails = parts.flatMap(first =>
        parts.flatMap(second =>
            parts.flatMap(third =>
                [1, 16, 40].map(times => `${first}${second}${third}`.repeat(times))
            )
        )
    )
    const refused = emails
        .flatMap(email => [email, `${email}@example.com`])
        .filter(email => !isValidUsername(deriveUsername(email)))
    expect(refused).toEqual([])
})

test.each([
    'ab',
    'a1',
    '9a',
    'foo.bar',
    'foo-bar',
    'foo_bar',
    'a'.repeat(32),
])('%j is valid', name => {
    expect(isValidUsername(name)).toBe(true)
})

test.each([
    '',
    'a',
    'FOO',
    'foo@bar',
    'foo bar',
    'foo!',
    '-foo',
    '_foo',
    '.foo',
    'fooé',
    'foo\n',
    'a'.repeat(33),
])('%j is not valid', name => {
    expect(isValidUsername(name)).toBe(false)
})
