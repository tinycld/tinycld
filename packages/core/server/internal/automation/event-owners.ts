// The people of an event, for a chain of jobs that must not ask the package again in each job. They can be too many for the
// payload of a job and for one value of `kv`, so `kv` has them in parts.

import type { Db } from 'ferrobase:server'
import { storeAnswer, storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'

/** A value of `kv` has 64 KiB, and an id with its quotes and its comma has 29 bytes. */
const PEOPLE_AT_ONCE = 1_000
/** The longest that `kv` keeps a value: the server can be off for days between two jobs. */
const TTL = 30 * 24 * 60 * 60 * 1000

export interface StoredOwners {
    key: string
    parts: number
}

const partKey = (key: string, part: number) => `${key}:${part}`

/**
 * Gives where the people are, or null when nobody knows them. The attempts of a job ask until one of them gets an answer.
 * The last one does not ask again: `ask` can be what ended the ones before it.
 */
export async function storeOwners(
    name: string,
    ask: () => Promise<readonly string[] | null>,
    isLast: boolean,
    db: Db,
    { kv }: Pick<EngineServer, 'kv'>
): Promise<StoredOwners | null> {
    const answerKey = `owners-of-${name}`
    const askedKey = `asked-for-${name}`
    const stored = await storedAnswer<StoredOwners>(db, answerKey)
    if (stored !== null) return stored.answer
    if (isLast && (await storedAnswer(db, askedKey)) !== null) return null
    await storeAnswer(db, askedKey, true)
    const people = await ask()
    if (people === null) return null
    return db.transaction(
        async () => {
            const key = `automation.event-owners:${crypto.randomUUID()}`
            let parts = 0
            for (let start = 0; start < people.length; start += PEOPLE_AT_ONCE) {
                const some = people.slice(start, start + PEOPLE_AT_ONCE)
                await kv.set(partKey(key, parts), some, { ttl: TTL })
                parts += 1
            }
            return { key, parts }
        },
        { key: answerKey }
    )
}

export async function ownersOfPart(
    { key }: StoredOwners,
    part: number,
    { kv }: Pick<EngineServer, 'kv'>
): Promise<ReadonlySet<string>> {
    const people = await kv.get<string[]>(partKey(key, part))
    if (people === null) throw new Error('the people of the event are lost')
    return new Set(people)
}
