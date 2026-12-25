import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'
import { expect, test } from 'vitest'

/** What comes out of a `catch` with the guard, in a list, so that a thrown `undefined` is not the same as nothing. */
function thrownFor(value: unknown): unknown[] {
    try {
        rethrowIfMemoryEnded(value)
        return []
    } catch (error) {
        return [error]
    }
}

test.each([null, undefined])('throws %s again', value => {
    expect(thrownFor(value)).toEqual([value])
})

test.each([
    new Error('the disk is full'),
    'a text',
    '',
    0,
    false,
    {},
])('lets the job go on after %s', value => {
    expect(thrownFor(value)).toEqual([])
})
