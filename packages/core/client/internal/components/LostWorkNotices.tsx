import type { LostWorkEntry } from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import { LostWorkCard } from './LostWorkCard'

/** The notices of the shell for documents that the user left, with changes that the server does not take. */
export function LostWorkNotices({ entries }: { entries: readonly LostWorkEntry[] }) {
    const cards = entries.map(entry => (
        <LostWorkCard
            key={entry.id}
            work={entry}
            heading={headingOf(entry.title)}
            from="shell"
            onOpenAgain={null}
            canDismiss
        />
    ))
    return <>{cards}</>
}

const headingOf = (title: string | undefined) =>
    title ? `Changes to “${title}” are not saved` : 'Changes to a document are not saved'
