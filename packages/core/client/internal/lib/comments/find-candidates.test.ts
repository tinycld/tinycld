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

test('finds a part of the name or of the email before @, in the order of the list', () => {
    expect(namesOf('AL')).toEqual(['Alan Turing', 'Zoe Álvarez'])
    expect(namesOf('ada lo')).toEqual(['Ada Lovelace'])
    expect(namesOf('uring')).toEqual(['Alan Turing'])
    const [ann] = [person('a.long.address', 'Ann')]
    expect(findCandidates([ann], 'addr', 'me')).toHaveLength(1)
})

test('does not find everybody by the domain of the organization', () => {
    expect(namesOf('example')).toEqual([])
    expect(namesOf('test')).toEqual([])
})

test('those with a word that starts with the text are first', () => {
    const people = [
        person('1', 'Joanna Park'),
        person('2', 'Mary Ann Bell'),
        person('3', 'Hanna Moss'),
        person('4', 'Anna Reed'),
        person('5', 'Susanna-Ann Hill'),
        person('6', 'Bob', { email: 'ann.b@example.test' }),
    ]
    const found = findCandidates(people, 'ann', 'me').map(({ userId }) => userId)
    expect(found).toEqual(['2', '4', '5', '6', '1', '3'])
})

test('a late person whose name starts with the text is in the list of 20', () => {
    const crowd = Array.from({ length: 30 }, (_, index) => person(`p${index}`, `Hanna ${index}`))
    const [first] = findCandidates([...crowd, person('ann', 'Ann')], 'ann', 'me')
    expect(first.userId).toBe('ann')
})

test('a name has no marks that turn its direction', () => {
    const [found] = findCandidates([person('eve', '\u202eEve\u202c')], 'eve', 'me')
    expect(found.displayName).toBe('Eve')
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
