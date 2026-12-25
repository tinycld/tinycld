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
    // The memory of the call ended: `object` in the log would tell nothing
    ['null', null, { error: 'NoValue' }],
    ['undefined', undefined, { error: 'NoValue' }],
])('gives the kind of %s, and never its text', (_name, error, kind) => {
    expect(kindOfError(error)).toEqual(kind)
})

test('the end of the memory does not pass later', () => {
    expect(isPassing(null)).toBe(false)
})
