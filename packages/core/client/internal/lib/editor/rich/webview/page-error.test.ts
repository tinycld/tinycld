// @vitest-environment happy-dom
import { expect, test } from 'vitest'
import { pageErrorOf } from './page-error'

test('nothing of the text of the user is in a page error', () => {
    const named = new Error('secret')
    named.name = 'secret'
    for (const error of [new RangeError('Invalid content <secret>'), named, 'secret', null]) {
        const said = pageErrorOf('document/set', error)
        expect(JSON.stringify(said)).not.toContain('secret')
        expect(said.doing).toBe('document/set')
    }
    expect(pageErrorOf('document/set', new RangeError('x')).name).toBe('RangeError')
})
