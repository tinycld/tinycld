import { expect, test } from 'vitest'
import { peopleOf, personOf } from './presence-people'

const ada = { id: 'u1', name: 'Ada', color: 'hsl(12, 70%, 45%)' }
const ben = { id: 'u2', name: 'Ben', color: '#22c55e' }

test('a person with two tabs is there one time, in the place of the first tab', () => {
    const entries = [ada, ben, { ...ada, color: '#000000' }].map((state, clientID) => ({
        clientID,
        state,
    }))
    expect(peopleOf(entries)).toEqual([ada, ben])
})

test('a color that a screen cannot show gives no color', () => {
    expect(personOf({ user: ada })).toEqual(ada)
    expect(personOf({ user: { ...ben, color: 'var(--x)' } })).toEqual({ id: 'u2', name: 'Ben' })
    expect(personOf({ user: { id: 'u2', name: 'Ben', color: 7 } })).toEqual({
        id: 'u2',
        name: 'Ben',
    })
})

test.each([
    null,
    undefined,
    'text',
    {},
    { user: null },
    { user: { id: 1, name: 'Ada' } },
])('the state %j has no person', state => {
    expect(personOf(state)).toBeNull()
})
