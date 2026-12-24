// A field of text or JSON has no maximum of its own. Without these limits, one user could store rows so large that a read of
// the rows of many users ends the memory of the server.
import { hooks, reject, type Tx } from 'ferrobase:server'

const MAX_NAME = 100
const PREFERENCE = { bytes: 16 * 1024, rows: 200 }
/** Only an owner or an admin writes a setting. Each client loads them. */
const SETTING_BYTES = 64 * 1024

interface NamedValue {
    app: string
    name: string
    value?: unknown
}

function checkName(name: string, field: string): void {
    if (name.length > MAX_NAME) {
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

hooks.before('core/user_preferences', 'create', ({ record }) => checkRow(record, PREFERENCE.bytes))
hooks.before('core/user_preferences', 'update', ({ record }) => checkRow(record, PREFERENCE.bytes))
hooks.before('core/settings', 'create', ({ record }) => checkRow(record, SETTING_BYTES))
hooks.before('core/settings', 'update', ({ record }) => checkRow(record, SETTING_BYTES))
hooks.before('core/hidden_apps', 'create', ({ record }) => checkName(record.package, 'package'))

async function checkNumber(user: string, db: Tx): Promise<void> {
    const [found] = await db.aggregate('core/user_preferences', {
        where: { user: { _eq: user } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(found?.values.count) > PREFERENCE.rows) {
        const message = `A person can have at most ${PREFERENCE.rows} saved preferences.`
        throw reject('too_many_preferences', message, { field: 'name' })
    }
}

// Not in a `before` hook: the count must have all the rows of this write. The server has one writer, so no other write comes
// between the count and the commit.
hooks.beforeCommit('core/user_preferences', async ({ changes, db }) => {
    const owners = changes.flatMap(({ record, old }) =>
        record !== null && record.user !== old?.user ? [record.user] : []
    )
    for (const user of new Set(owners)) await checkNumber(user, db)
})
