import { createLiveQueryCollection, eq } from '@tanstack/db'
import type { useUsers } from '@tinycld/core/client/lib/use-users'

/**
 * Keeps the row of a user in the store until the result is called. For a write that comes after a long wait, such as an
 * upload: an update needs the row, and the row goes when the last screen that reads it goes.
 */
export function holdUser(users: ReturnType<typeof useUsers>, id: string): () => Promise<void> {
    const held = createLiveQueryCollection({
        query: q => q.from({ user: users }).where(({ user }) => eq(user.id, id)),
    })
    const subscription = held.subscribeChanges(() => {})
    return () => {
        subscription.unsubscribe()
        return held.cleanup()
    }
}
