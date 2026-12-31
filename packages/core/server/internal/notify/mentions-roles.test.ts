import type { Tx } from 'ferrobase:server'
import { sendMentions } from '@tinycld/core/server/internal/notify/mentions'
import { expect, test, vi } from 'vitest'

// No server gives a user who is not deleted an empty role. `activeUsers` gives one when no read of a role has the id,
// so the database here answers like that.

const AUTHOR = 'author0000000000'
const OTHER = 'other00000000000'

function dbWithNoRole() {
    const aggregate = vi.fn(
        async (collection: string, query: { where: { _and?: [{ role?: unknown }] } }) =>
            collection !== 'users' || query.where._and?.[0].role
                ? []
                : [{ group: [AUTHOR], values: { rows: 1 } }]
    )
    const db = { aggregate, find: async () => [], create: vi.fn() }
    return { db: db as unknown as Tx, aggregate }
}

test('a user with an empty role mentions nobody', async () => {
    const { db, aggregate } = dbWithNoRole()
    const send = vi.fn()
    const input = {
        type: 'comment_mention',
        comment: {
            collection: 'widgets/comments',
            id: 'comment000000000',
            body: `[[@${OTHER}]] look`,
            author: AUTHOR,
            authorName: null,
        },
        target: { collection: 'widgets/notes', id: 'note000000000000' },
        path: '/a/widgets',
    }
    await sendMentions(db, 'widgets', input, send, { warn: vi.fn() })
    // The first step after the check of the author reads the switches of the persons
    const read = aggregate.mock.calls.map(([collection]) => collection)
    expect(read).not.toContain('core/user_preferences')
    expect(send).not.toHaveBeenCalled()
})
