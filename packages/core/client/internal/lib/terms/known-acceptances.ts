import type { Db } from '@tinycld/core/client/lib/data'

/**
 * The packages whose acceptance the app knew one time. A `Db` belongs to one user of one server, so the next user starts
 * with no knowledge.
 *
 * An acceptance is final: nobody can change or delete a decision, and the version of the terms is a part of the build.
 * New terms come only with a new build. A web page loads again then, because the server closes its connection. A native
 * app can stay connected with its old build, and there an acceptance of the next version can arrive. The owner accepted
 * the version that this app has, so its open page stays until the app starts again.
 */
const known = new WeakMap<Db, Set<string>>()

export function noteAccepted(db: Db, names: Iterable<string>): void {
    const accepted = known.get(db) ?? new Set()
    for (const name of names) accepted.add(name)
    known.set(db, accepted)
}

/**
 * True also after the app lost the decisions, and after an acceptance of another version, so that an open page with text
 * that is not saved stays.
 */
export const wasAccepted = (db: Db | null, name: string): boolean =>
    db !== null && known.get(db)?.has(name) === true
