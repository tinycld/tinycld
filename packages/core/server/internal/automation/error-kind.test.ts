import { isPassing, kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { expect, test } from 'vitest'

test.each([
    ['an error', new TypeError('a private value'), { error: 'TypeError' }],
    [
        'a code',
        Object.assign(new Error('x'), { code: 'storage' }),
        { error: 'Error', code: 'storage' },
    ],
    ['a code that is no text', Object.assign(new Error('x'), { code: 5 }), { error: 'Error' }],
    ['a text', 'a private value', { error: 'string' }],
    ['null', null, { error: 'null' }],
    ['undefined', undefined, { error: 'undefined' }],
])('gives the kind of %s, and never its text', (_name, error, kind) => {
    expect(kindOfError(error)).toEqual(kind)
})

test('an error with no value does not pass later', () => {
    expect(isPassing(null)).toBe(false)
})
