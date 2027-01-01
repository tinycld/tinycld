import type {
    ContactSuggestion,
    ContactSuggestionsProps,
} from '@tinycld/core/client/lib/contact-suggestions/types'

// No collection: the spec is about the slot, not about the address book of a package
const people: readonly ContactSuggestion[] = [
    { id: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' },
    { id: 'grace', name: 'Grace Hopper', email: 'grace@example.com' },
]

export default function Suggestions({ text, children }: ContactSuggestionsProps) {
    const typed = text.trim().toLowerCase()
    const fits = ({ name, email }: ContactSuggestion) =>
        `${name} ${email}`.toLowerCase().includes(typed)
    return children(typed === '' ? [] : people.filter(fits))
}
