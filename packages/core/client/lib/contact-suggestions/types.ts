/**
 * The slot `core.contactSuggestions`: the package that keeps an address book gives the suggestions of a recipient field.
 * `ContactSuggestions` of `client/components/ContactSuggestions` draws it.
 */
import type { ComponentType, ReactNode } from 'react'

export interface ContactSuggestion {
    id: string
    name: string
    email: string
}

export interface ContactSuggestionsProps {
    /** What the user typed. */
    text: string
    /** Draws the suggestions. The entry calls it with what fits `text`. */
    children: (found: readonly ContactSuggestion[]) => ReactNode
}

export type ContactSuggestionsEntry = ComponentType<ContactSuggestionsProps>
