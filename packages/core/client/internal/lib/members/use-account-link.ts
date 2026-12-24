import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useState } from 'react'

/**
 * The live fields of an account whose change makes the server end each link that was sent. Other ends are not live: a
 * sign-out everywhere, a reset of two-step verification, a new password, and a newer link.
 */
const trustOf = ({ role, disabled, email }: Member) => [role, disabled, email].join(' ')

/** How many times a change of the account ended the links that were sent, since the first render. */
export function useLinkEnds(member: Member): number {
    const trust = trustOf(member)
    const [seen, setSeen] = useState({ trust, ends: 0 })
    if (seen.trust !== trust) setSeen({ trust, ends: seen.ends + 1 })
    return seen.ends
}

interface ShownLink {
    link: MemberLink | null
    /** The link that was on the screen does not work now. */
    isEnded: boolean
}

/** The link of an account on the screen. It goes away when `ends` (`useLinkEnds`) changes, or with `endLink`. */
export function useAccountLink(ends: number, first: MemberLink | null = null) {
    const [shown, setShown] = useState<ShownLink>({ link: first, isEnded: false })
    const [seenEnds, setSeenEnds] = useState(ends)
    // From the present state: the answer that ends the link can come a long time after the render that asked for it
    const endLink = () =>
        setShown(current => (current.link === null ? current : { link: null, isEnded: true }))
    if (ends !== seenEnds) {
        setSeenEnds(ends)
        endLink()
    }
    const showLink = (link: MemberLink) => setShown({ link, isEnded: false })
    return { ...shown, showLink, endLink }
}
