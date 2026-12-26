// A field of JSON has no maximum of its own. Without these limits, one user could store rows so large that a read of the
// rows of many users ends the memory of the server.
import { hooks, reject, type Tx } from 'ferrobase:server'
import { refuseLargeValue, SETTING_BYTES } from '@tinycld/core/server/internal/shell/value-size'

const PREFERENCE = { bytes: 16 * 1024, rows: 200 }

// The rows of one write are stored one after the other, so the count has the earlier rows of the same write. The server has
// one writer, so no other write comes between. Not in a `beforeCommit` hook: with one on this collection, a `beforeCommit`
// hook of a package could not write a preference.
async function checkRoom(user: string, db: Tx): Promise<void> {
    const [found] = await db.aggregate('core/user_preferences', {
        where: { user: { _eq: user } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(found?.values.count) >= PREFERENCE.rows) {
        const message = `A person can have at most ${PREFERENCE.rows} saved preferences.`
        throw reject('too_many_preferences', message, { field: 'name' })
    }
}

hooks.before('core/user_preferences', 'create', async ({ record, db }) => {
    refuseLargeValue(record.value, PREFERENCE.bytes)
    await checkRoom(record.user, db)
})
hooks.before('core/user_preferences', 'update', async ({ record, old, db }) => {
    refuseLargeValue(record.value, PREFERENCE.bytes)
    if (record.user !== old.user) await checkRoom(record.user, db)
})
hooks.before('core/settings', 'create', ({ record }) =>
    refuseLargeValue(record.value, SETTING_BYTES)
)
hooks.before('core/settings', 'update', ({ record }) =>
    refuseLargeValue(record.value, SETTING_BYTES)
)
