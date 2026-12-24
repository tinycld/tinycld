import { firstPeople, MAX_SHOWN_PEOPLE } from '@tinycld/core/client/internal/lib/setup/first-people'
import { expect, it } from 'vitest'

/** The last person comes first. */
const peopleOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        id: count - index,
        name: `Person ${count - index}`,
        email: null,
    }))

it('shows each person by name, up to the limit', () => {
    expect(firstPeople([])).toEqual({ shown: [], othersText: null })
    const { shown, othersText } = firstPeople(peopleOf(MAX_SHOWN_PEOPLE))
    expect(shown.map(({ id }) => id)).toEqual(
        Array.from({ length: MAX_SHOWN_PEOPLE }, (_, index) => index + 1)
    )
    expect(othersText).toBeNull()
})

it('counts the others', () => {
    const one = firstPeople(peopleOf(MAX_SHOWN_PEOPLE + 1))
    expect(one.shown).toHaveLength(MAX_SHOWN_PEOPLE)
    expect(one.shown.at(-1)?.name).toBe(`Person ${MAX_SHOWN_PEOPLE}`)
    expect(one.othersText).toBe('And 1 other person')
    expect(firstPeople(peopleOf(MAX_SHOWN_PEOPLE + 300)).othersText).toBe('And 300 other persons')
})
