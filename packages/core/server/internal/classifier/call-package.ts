// The calls of the functions of a package that say what a request sends.

import { log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import type {
    ClassificationEvidence,
    ClassificationOptions,
    ClassificationSource,
    ClassifiedRecord,
} from '@tinycld/core/server/internal/classifier/entries'
import { checkEvidence, type Member } from '@tinycld/core/server/internal/classifier/groups'
import type { Stage } from '@tinycld/core/server/internal/classifier/payload'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** For all the functions of a package that one run of a job calls. A job has 10 s. */
export const PACKAGE_LIMIT_MS = 5_000
/** One user whose `options` never end must leave time for the others. */
const OPTIONS_LIMIT_MS = 2_000

export interface PackageCall {
    app: string
    source: ClassificationSource
    /** After an error, core does not call the functions again. */
    isLastTry: boolean
}

/** One line for each call with an error. The text of the error can have the evidence. */
function logError({ app, isLastTry }: PackageCall, call: string, users: number, error: unknown) {
    const about = { app, call, users, ...kindOfError(error) }
    if (isLastTry) {
        log.error('classifier.package', 'a function of a package failed at each try', about)
    } else {
        log.warn('classifier.package', 'a function of a package failed and gets a new try', about)
    }
}

const optionsForm = z.object({
    labels: z.enum(['personal', 'org']).optional(),
    needsFull: z.boolean().optional(),
})

export interface Chosen {
    options: { user: Actor; options: ClassificationOptions }[]
    failed: Actor[]
}

/** Asks for the options of all users at one time. An error for one user is not one for the others. */
export async function optionsOf(call: PackageCall, users: readonly Actor[]): Promise<Chosen> {
    const { source } = call
    const chosen: Chosen = { options: [], failed: [] }
    const errors: unknown[] = []
    await Promise.all(
        users.map(async user => {
            try {
                const given = await withinTime(OPTIONS_LIMIT_MS, () => source.options?.(user))
                chosen.options.push({ user, options: optionsForm.parse(given ?? {}) })
            } catch (error) {
                chosen.failed.push(user)
                errors.push(error)
            }
        })
    )
    if (errors.length > 0) logError(call, 'options', errors.length, errors[0])
    return chosen
}

/** The texts for these users, or null after an error. */
export async function evidenceOf(
    call: PackageCall,
    { collection, recordId }: ClassifiedRecord,
    members: readonly Member[],
    stage: Stage,
    limitMs: number
): Promise<readonly ClassificationEvidence[] | null> {
    const users = members.map(({ user }) => user)
    try {
        const given = await withinTime(limitMs, () =>
            call.source.evidence({ collection, recordId, users }, { stage })
        )
        return checkEvidence(given, members)
    } catch (error) {
        logError(call, 'evidence', users.length, error)
        return null
    }
}
