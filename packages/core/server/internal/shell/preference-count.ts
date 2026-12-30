// The schema bounds the size of one preference. Without a limit of their number, one user could store so many rows that a
// read of the rows of many users ends the memory of the server.
import { hooks, reject, type Tx } from 'ferrobase:server'

const MOST_PREFERENCES = 200

// The rows of one write are stored one after the other, so the count has the earlier rows of the same write. The server has
// one writer, so no other write comes between. Not in a `beforeCommit` hook: with one on this collection, a `beforeCommit`
// hook of a package could not write a preference.
async function checkRoom(user: string, db: Tx): Promise<void> {
    const [found] = await db.aggregate('core/user_preferences', {
        where: { user: { _eq: user } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(found?.values.count) >= MOST_PREFERENCES) {
        const message = `A person can have at most ${MOST_PREFERENCES} saved preferences.`
        throw reject('too_many_preferences', message, { field: 'name' })
    }
}

hooks.before('core/user_preferences', 'create', ({ record, db }) => checkRoom(record.user, db))
hooks.before('core/user_preferences', 'update', async ({ record, old, db }) => {
    if (record.user !== old.user) await checkRoom(record.user, db)
})
