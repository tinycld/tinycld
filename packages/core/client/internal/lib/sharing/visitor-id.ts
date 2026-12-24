import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { log } from '@tinycld/core/client/lib/logger'

// The id keeps the name of a visitor, such as "Anon Otter", over all visits. It is personal, because it says which visits
// are of one person, but it opens nothing. It has nothing to do with a user, so it stays at a sign-out. Each server has an
// id of its own, so that two servers cannot see that a person visited both.
const keyOf = (server: string) => `tinycld_share_visitor ${server}`

/** Undefined at the first visit, and in a browser that blocks site data: the server then makes a new one. */
export function readVisitorId(server: string): string | undefined {
    try {
        return getKeyValueStorage().getItem(keyOf(server)) ?? undefined
    } catch {
        return undefined
    }
}

export function saveVisitorId(server: string, visitorId: string): void {
    try {
        getKeyValueStorage().setItem(keyOf(server), visitorId)
    } catch {
        log.info('core.share-visitor', 'the browser keeps no id of the visitor')
    }
}
