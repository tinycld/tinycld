import { findCandidates } from '@tinycld/core/client/internal/lib/comments/find-candidates'
import { expect, test } from 'vitest'

const person = (id: string, name: string, more = {}) => ({
    id,
    name,
    email: `${id}@example.test`,
    isGuest: false,
    ...more,
})

const PEOPLE = [
    person('ada', 'Ada Lovelace'),
    person('alan', 'Alan Turing'),
    person('gus', 'Al Guest', { isGuest: true }),
    person('zoe', 'Zoe Álvarez'),
]
const namesOf = (search: string, me = 'me') =>
    findCandidates(PEOPLE, search, me).map(({ displayName }) => displayName)

test('finds a part of the name or of the email, in the order of the list', () => {
    expect(namesOf('AL')).toEqual(['Alan Turing', 'Zoe Álvarez'])
    expect(namesOf('love')).toEqual(['Ada Lovelace'])
    expect(namesOf('zoe@ex')).toEqual(['Zoe Álvarez'])
})

test('offers no guest and not the user', () => {
    expect(namesOf('guest')).toEqual([])
    expect(namesOf('al', 'alan')).toEqual(['Zoe Álvarez'])
})

test('a search with no text finds nobody, and a percent sign is text', () => {
    for (const search of ['', '  ', '%', '_']) expect(namesOf(search)).toEqual([])
})

test('offers at most 20 people', () => {
    const crowd = Array.from({ length: 30 }, (_, index) => person(`p${index}`, `Person ${index}`))
    expect(findCandidates(crowd, 'person', 'me')).toHaveLength(20)
})

test('a person with no name shows with the email, and the mention has only its first part', () => {
    const nameless = [person('ann', ''), person('bo', '', { email: null })]
    expect(findCandidates(nameless, 'ann', 'me')).toEqual([
        { userId: 'ann', displayName: 'ann', secondary: 'ann@example.test' },
    ])
    expect(findCandidates(nameless, 'b', 'me')).toEqual([])
})
