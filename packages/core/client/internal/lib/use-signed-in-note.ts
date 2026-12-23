import { shownName } from '@tinycld/core/client/internal/lib/server-text'
import { useAuth } from '@tinycld/core/client/lib/auth'

/** For a page that a link opened while a user is signed in, or null: the server does not tell whose link it is. */
export function useSignedInNote(): string | null {
    const { user } = useAuth({ throwIfAnon: false })
    if (user === null) return null
    return `You are signed in as ${shownName(user)}. This link can be for another account.`
}
