// Rows for the tests of the storage limit. Core has no package that stores files, so nothing makes the counters. The tests
// write them, and users in a chosen number and order, with no hook.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { entryOf } from '@tinycld/core/server/internal/quota/usage'

export interface TestUser {
    id?: string
    name?: string
    email?: string | null
    disabled?: boolean
    deleted?: boolean
}

/** The database of the one server that keeps its data in `directory`. */
export function testRows(directory: string) {
    function run<T>(work: (database: DatabaseSync) => T): T {
        const [path] = globSync(join(directory, '*/db/data.sqlite'))
        if (path === undefined) throw new Error(`no server has its data in ${directory}`)
        const database = new DatabaseSync(path)
        try {
            database.exec('PRAGMA busy_timeout = 5000')
            // The triggers of `users` call these functions of Ferrobase
            database.function('ferrobase_auth_scope', () => 1)
            database.function('ferrobase_owner_role', () => null)
            return work(database)
        } finally {
            database.close()
        }
    }

    /** The counter of one package: of a user, or with null of the organization. */
    const count = (bytes: number, user: string | null, pkg = 'widgets') =>
        run(database => {
            const sql = `INSERT INTO core_storage_usage (id, entry, package, user, bytes, _version, _seq)
                VALUES (?, ?, ?, ?, ?, 1, 1)`
            database.prepare(sql).run(newId(), entryOf(pkg, user), pkg, user, bytes)
        })

    /** Gives the id. A user of this function cannot sign in. */
    function addUser({ id = newId(), name = '', email = null, ...state }: TestUser): string {
        const { disabled = false, deleted = false } = state
        run(database => {
            const sql = `INSERT INTO users (id, role, name, email, disabled, deleted)
                VALUES (?, 'member', ?, ?, ?, ?)`
            database.prepare(sql).run(id, name, email, Number(disabled), Number(deleted))
        })
        return id
    }

    return { run, count, addUser }
}
