import { expect, it } from 'vitest'
import { withContext } from './rule-context'

const ctx = { today: '2026-02-28', userId: 'ann' }

it('puts the day and the user in the place of their operations', () => {
    expect(withContext({ today: [] }, ctx)).toBe('2026-02-28')
    expect(withContext({ or: [{ '==': [{ var: 'who' }, { me: [] }] }, true] }, ctx)).toEqual({
        or: [{ '==': [{ var: 'who' }, 'ann'] }, true],
    })
})

it('gives the same object when it has no such operation', () => {
    const rule = { and: [{ hasValue: [{ var: 'kind' }, 'me'] }, { in: ['today', ['a']] }] }
    expect(withContext(rule, ctx)).toBe(rule)
})

// JSON Logic reads an object with more than one key as a value
it('leaves an object that is no operation', () => {
    const value = { me: [], other: 1 }
    expect(withContext(value, ctx)).toBe(value)
})
