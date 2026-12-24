import { findCandidates } from '@tinycld/core/client/internal/lib/comments/find-candidates'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { usePersons } from '@tinycld/core/client/lib/use-persons'

/** The people for the text after `@`. It reads nobody before the first letter, and nobody at all for a guest. */
export function useMentionSearch(search: string, { disabled = false } = {}) {
    const { user } = useAuth()
    const { isGuest, isReady: hasRole } = useCurrentRole()
    const isEnabled = !disabled && hasRole && !isGuest && search.trim() !== ''
    const { persons, isReady, isError } = usePersons({ isEnabled })
    return {
        candidates: isEnabled ? findCandidates(persons, search, user.id) : [],
        /** What to say in place of the list. */
        message: isEnabled ? messageOf({ isReady, isError }) : null,
    }
}

function messageOf({ isReady, isError }: { isReady: boolean; isError: boolean }): string {
    if (isReady) return 'No person found'
    return isError ? 'The list of people did not load' : 'Loading people…'
}
