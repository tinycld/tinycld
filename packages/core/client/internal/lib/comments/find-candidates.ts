import type { MentionSuggestion } from '@tinycld/core/client/internal/lib/comments/mention-edit'
import type { Person } from '@tinycld/core/client/lib/use-persons'
import { cleanName, nameOfPerson } from '@tinycld/core/shared/internal/lib/person-name'

/** A longer list is no help: the user types one more letter. */
const MOST = 20

/** With no accents: most keyboards have no quick way to type the Á of Álvarez. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const LETTER = /[\p{L}\p{N}]/u

/** 0: a word starts with the search text. 1: the text is in a word. Null: it is not there. */
function rankOf(text: string, search: string): number | null {
    let place = text.indexOf(search)
    if (place < 0) return null
    for (; place >= 0; place = text.indexOf(search, place + 1)) {
        if (place === 0 || !LETTER.test(text[place - 1])) return 0
    }
    return 1
}

/** Not the domain of the email: it is the same for most people, so a search for it would find everybody. */
const searchedText = ({ name, email }: Person) =>
    fold(`${cleanName(name)}\n${email?.split('@')[0] ?? ''}`)

/**
 * The people to offer for a search text. It can be any part of the name or of the email before `@`. Those with a word that
 * starts with it are first, and each part of the list has the order of `persons`.
 */
export function findCandidates(
    persons: readonly Person[],
    search: string,
    ownId: string
): MentionSuggestion[] {
    const text = fold(search.trim())
    if (text === '') return []
    const found = persons
        // A guest cannot open the documents of the others, and a mention of oneself notifies nobody
        .filter(person => !person.isGuest && person.id !== ownId && nameOfPerson(person) !== '')
        .map(person => ({ person, rank: rankOf(searchedText(person), text) }))
    return [0, 1]
        .flatMap(rank => found.filter(entry => entry.rank === rank))
        .slice(0, MOST)
        .map(({ person }) => ({
            userId: person.id,
            displayName: nameOfPerson(person),
            ...(person.email && { secondary: person.email }),
        }))
}
