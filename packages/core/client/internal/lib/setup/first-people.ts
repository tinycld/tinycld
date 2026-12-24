import {
    compareNames,
    type NamedMember,
} from '@tinycld/core/client/internal/lib/members/use-members'

export const MAX_SHOWN_PEOPLE = 20

/** The first persons by name, and a line with the number of the others. A package can bring in hundreds at one time. */
export function firstPeople<Person extends NamedMember>(people: readonly Person[]) {
    const others = people.length - MAX_SHOWN_PEOPLE
    const noun = others === 1 ? 'person' : 'persons'
    return {
        shown: [...people].sort(compareNames).slice(0, MAX_SHOWN_PEOPLE),
        othersText: others > 0 ? `And ${others} other ${noun}` : null,
    }
}
