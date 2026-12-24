// A field of text or JSON has no maximum of its own. Without these limits, one user could store rows so large that a read of
// the rows of many users ends the memory of the server.
import { hooks, reject, type Tx } from 'ferrobase:server'

const MAX_NAME = 100
const PREFERENCE = { bytes: 16 * 1024, rows: 200 }
/** Only an owner or an admin writes a setting. Each user but a guest can read all of them. */
const SETTING_BYTES = 64 * 1024

interface NamedValue {
    app: string
    name: string
    value?: unknown
}

function checkName(name: string, field: string): void {
    // `name.length` counts an emoji two times. It comes first, because a client can send a name of one MiB
    if (name.length > 2 * MAX_NAME || [...name].length > MAX_NAME) {
        const message = `A name can have at most ${MAX_NAME} characters.`
        throw reject('name_too_long', message, { field })
    }
}

const bytesOf = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value ?? null)).byteLength

function checkRow(row: NamedValue, maxBytes: number): void {
    checkName(row.app, 'app')
    checkName(row.name, 'name')
    if (bytesOf(row.value) > maxBytes) {
        const message = `This value is too large to save. It can have at most ${maxBytes / 1024} KB.`
        throw reject('value_too_large', message, { field: 'value' })
    }
}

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
    checkRow(record, PREFERENCE.bytes)
    await checkRoom(record.user, db)
})
hooks.before('core/user_preferences', 'update', async ({ record, old, db }) => {
    checkRow(record, PREFERENCE.bytes)
    if (record.user !== old.user) await checkRoom(record.user, db)
})
hooks.before('core/settings', 'create', ({ record }) => checkRow(record, SETTING_BYTES))
hooks.before('core/settings', 'update', ({ record }) => checkRow(record, SETTING_BYTES))
hooks.before('core/hidden_apps', 'create', ({ record }) => checkName(record.package, 'package'))
