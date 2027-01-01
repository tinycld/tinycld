import { slot } from 'ferrobase:packages'
import { SlotEntryView } from '@tinycld/core/client/components/SlotEntries'
import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import type { ContactSuggestionsProps } from '@tinycld/core/client/lib/contact-suggestions/types'

const packageOf = (entry: { package: string }) => entry.package

/**
 * The suggestions of the first package that gives an entry in the slot `core.contactSuggestions`. `children` gets an empty
 * list while the entry loads, when it fails, and when no package gives one. Put only the list in `children`: it mounts
 * again when the entry is there.
 */
export function ContactSuggestions({ text, children }: ContactSuggestionsProps) {
    const [entry] = useOpenPackages(slot('core.contactSuggestions'), packageOf)
    const none = children([])
    if (!entry) return none
    return (
        <SlotEntryView
            key={entry.package}
            entry={entry}
            props={{ text, children }}
            fallback={none}
        />
    )
}
