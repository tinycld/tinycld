import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useState } from 'react'

/**
 * The live fields of an account whose change makes the server end each link that was sent. Other ends are not live: a
 * sign-out everywhere, a reset of two-step verification, a new password, and a newer link.
 */
export const trustOf = ({ role, disabled, email }: Member) => [role, disabled, email].join(' ')

/** True from the first change of `value` on, also when the first value comes back. */
export function useHasChanged(value: string): boolean {
    const [first] = useState(value)
    const [hasChanged, setHasChanged] = useState(false)
    if (!hasChanged && value !== first) setHasChanged(true)
    return hasChanged
}

/** The reset link on the screen. It goes away when `trust` (`trustOf`) changes, or with `endLink`. */
export function useAccountLink(trust: string) {
    const [link, setLink] = useState<MemberLink | null>(null)
    const [isEnded, setIsEnded] = useState(false)
    const [seenTrust, setSeenTrust] = useState(trust)
    const endLink = () => {
        setLink(null)
        if (link !== null) setIsEnded(true)
    }
    if (trust !== seenTrust) {
        setSeenTrust(trust)
        endLink()
    }
    const showLink = (made: MemberLink) => {
        setLink(made)
        setIsEnded(false)
    }
    return { link, isEnded, showLink, endLink }
}
