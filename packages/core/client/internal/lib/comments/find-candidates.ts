import type { MentionSuggestion } from '@tinycld/core/client/internal/lib/comments/mention-edit'
import type { Person } from '@tinycld/core/client/lib/use-persons'

/** A longer list is no help: the user types one more letter. */
const MOST = 20

/** The start of an email address, for a person with no name: a comment must not give the whole address to a visitor. */
export const nameOf = ({ name, email }: Pick<Person, 'name' | 'email'>) =>
    name.trim() || (email?.split('@')[0] ?? '')

/** With no accents: most keyboards have no quick way to type the Á of Álvarez. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The people to offer for a search text, in the order of `persons`. */
export function findCandidates(
    persons: readonly Person[],
    search: string,
    ownId: string
): MentionSuggestion[] {
    const text = fold(search.trim())
    if (text === '') return []
    return persons
        .filter(
            person =>
                // A guest cannot open the documents of the others, and a mention of oneself notifies nobody
                !person.isGuest &&
                person.id !== ownId &&
                nameOf(person) !== '' &&
                fold(`${person.name}\n${person.email ?? ''}`).includes(text)
        )
        .slice(0, MOST)
        .map(person => ({
            userId: person.id,
            displayName: nameOf(person),
            ...(person.email && { secondary: person.email }),
        }))
}
