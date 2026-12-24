// Which users share one request to the provider: only those for whom the request would have the same bytes. So no user gets
// a result that comes from a text that this user may not read.

import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import type { ClassificationEvidence } from '@tinycld/core/server/internal/classifier/entries'
import {
    type Evidence,
    fitEvidence,
    payloadOf,
    type Stage,
    type TaxonomyLabel,
} from '@tinycld/core/server/internal/classifier/payload'
import type { OwnOption } from '@tinycld/core/server/internal/classifier/works'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export interface Member {
    /** The id of the row of `core/classifier_requests`. */
    request: string
    user: Actor
    labels: readonly TaxonomyLabel[]
    needsFull: boolean
    /** In the second stage, the option of the first answer. The labels can have changed since then. */
    firstOption?: OwnOption
}

export interface Group {
    members: Member[]
    evidence: Evidence
    /** The body of the request. */
    payload: string
    needsFull: boolean
}

export interface Grouped {
    groups: Group[]
    /** The labels and the metadata are too large for a request. */
    tooLarge: Member[]
    /** In the second stage, there is no text to send. */
    withoutBody: Member[]
}

const givenForm = z.array(
    z.object({
        users: z.array(z.string()),
        metadata: z.record(z.string(), z.string()),
        body: z.string().nullish(),
    })
)

/** Checks what a package gave. It throws for a wrong form, for a user who was not asked for, and for one in two groups. */
export function checkEvidence(
    given: unknown,
    members: readonly Member[]
): readonly ClassificationEvidence[] {
    const evidence = givenForm.parse(given)
    const open = new Set(members.map(({ user }) => user.id))
    for (const id of evidence.flatMap(({ users }) => users)) {
        if (!open.delete(id)) throw new Error('a user who was not asked for, or in two groups')
    }
    return evidence
}

export function groupsOf(
    members: readonly Member[],
    given: readonly ClassificationEvidence[],
    stage: Stage
): Grouped {
    const groups = new Map<string, Group>()
    const tooLarge: Member[] = []
    const withoutBody: Member[] = []
    const byUser = new Map(members.map(member => [member.user.id, member]))
    for (const { users, metadata, body } of given) {
        // The text of a request is large, and most users have the same labels
        const fitted = new Map<string, { evidence: Evidence; payload: string } | null>()
        for (const id of users) {
            const member = byUser.get(id)
            if (member === undefined) continue
            const { labels, needsFull } = member
            const labelsKey = JSON.stringify(
                labels.map(({ name, assignWhen }) => [name, assignWhen])
            )
            let fit = fitted.get(labelsKey)
            if (fit === undefined) {
                const evidence = fitEvidence(labels, metadata, body ?? undefined)
                fit = evidence && { evidence, payload: payloadOf(evidence, stage) }
                fitted.set(labelsKey, fit)
            }
            if (fit === null) {
                tooLarge.push(member)
                continue
            }
            if (stage === 'full' && fit.evidence.body === null) {
                withoutBody.push(member)
                continue
            }
            // An automatic action decides about the second request, so it is a part of the question then
            const actions = needsFull && labels.map(({ autoAction }) => autoAction)
            const key = JSON.stringify([actions, fit.payload])
            const group = groups.get(key)
            if (group) group.members.push(member)
            else {
                const evidence = { ...fit.evidence, labels }
                const { payload } = fit
                groups.set(key, { members: [member], evidence, payload, needsFull })
            }
        }
    }
    return { groups: [...groups.values()], tooLarge, withoutBody }
}
