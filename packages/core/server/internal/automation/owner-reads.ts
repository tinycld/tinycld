// What an action at work reads as the owner of its rule.

import type { AggregateDb, ReadDb } from 'ferrobase:server'
import { type Actor, runActor } from '@tinycld/core/server/internal/automation/owner'

export interface OfOwner {
    /** It needs full authority. */
    db: ReadDb & AggregateDb
    rule: Parameters<typeof runActor>[1]
    /** The one at the event. */
    owner: { id: string }
    trigger: { ref: string }
}

/**
 * Runs a read with the rules of the owner. An action can take some seconds, and Ferrobase does not look at the row of a
 * user in `as`: so without this, an action goes on to read as a person who is deleted, disabled or without the role.
 *
 * The check before the read gives the role of now. The check after it is for a change during the read: what is read after
 * the delete of the owner is never given.
 */
export async function readAsOwner<T>(
    { db, rule, owner, trigger }: OfOwner,
    read: (actor: Actor) => Promise<T>
): Promise<T> {
    const actorOfNow = async () => {
        const actor = await runActor(db, rule, owner.id, trigger.ref)
        if ('refused' in actor) throw new Error(actor.refused)
        return actor
    }
    const answer = await read(await actorOfNow())
    await actorOfNow()
    return answer
}
