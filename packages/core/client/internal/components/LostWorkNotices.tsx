import type { LostWorkEntry } from '@tinycld/core/client/internal/lib/stores/lost-work-store'
import { useAnnouncement } from '@tinycld/core/client/internal/lib/use-announcement'
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { useEffect, useRef } from 'react'
import { ScrollView, useWindowDimensions, View } from 'react-native'
import { Announcement } from './Announcement'
import { LostWorkCard, lostWorkSentence } from './LostWorkCard'

/** The most of the height of the window that the notices take. More of them scroll. */
const MOST_OF_HEIGHT = 0.6

/** The notices of the shell for documents that the user left, with changes that the server does not take. */
export function LostWorkNotices({ entries }: { entries: readonly LostWorkEntry[] }) {
    const { height } = useWindowDimensions()
    if (entries.length === 0) return null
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
    return (
        <ScrollView
            testID="lost-work-notices"
            className="w-full max-w-md"
            contentContainerClassName="gap-1"
            style={{ flexGrow: 0, maxHeight: height * MOST_OF_HEIGHT }}
        >
            {cards}
        </ScrollView>
    )
}

/**
 * Says each notice to a screen reader, one time, when it first shows in the shell. It is in the app also while there is
 * none: a screen reader can miss a region that comes with its text in it.
 */
export function LostWorkAnnouncer({ entries }: { entries: readonly LostWorkEntry[] }) {
    const announcement = useSaidOnce(entries)
    // An open dialog must not hide it
    const inertExemptRef = useInertExempt()
    return (
        <View ref={inertExemptRef} className="absolute">
            <Announcement {...announcement} />
        </View>
    )
}

// By the id and not by the text: two notices can have the same words
function useSaidOnce(entries: readonly LostWorkEntry[]) {
    const { announcement, announce } = useAnnouncement()
    const said = useRef(new Set<number>())
    useEffect(() => {
        const fresh = entries.filter(entry => !said.current.has(entry.id))
        if (fresh.length === 0) return
        for (const entry of fresh) said.current.add(entry.id)
        announce(fresh.map(entry => lostWorkSentence(entry, headingOf(entry.title))).join(' '))
    })
    return announcement
}

const headingOf = (title: string | undefined) =>
    title ? `Changes to “${title}” are not saved` : 'Changes to a document are not saved'
