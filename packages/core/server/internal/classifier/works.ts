// What the jobs of a classification give one another. A payload has no evidence.

import type { ClassifiedRecord } from '@tinycld/core/server/internal/classifier/entries'
import type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'
import type {
    ClassifyResult,
    ClassifyStep,
    StepState,
} from '@tinycld/core/server/internal/classifier/steps'

export const STEP_JOB = 'classifier-step'
export const END_JOB = 'classifier-end'

/** The own row of a user for an option. The name and the condition are the same for all users of a request. */
export type OwnOption = Pick<TaxonomyLabel, 'id' | 'label' | 'autoAction'>

interface Target extends ClassifiedRecord {
    app: string
    /** Each job has the next number, and a row of `core/classifier_requests` has that of the job that it waits for. */
    step: number
}

export interface StepPayload extends Target, StepState {
    /** The ids of rows of `core/classifier_requests`, `MOST_USERS` at most. */
    requests: string[]
    /** The options of the first answer, by the id of the request. */
    firstOptions: Record<string, OwnOption>
}

/** A user who waits for a result. */
export interface OpenUser {
    /** The id of the row of `core/classifier_requests`. */
    request: string
    user: string
    /** The option of the answer that `step` has. */
    option?: OwnOption
}

/** What comes next for some users. A cost in `step` is for all of them together. */
export interface Ending {
    /** The users of a group go on in one job. */
    groups: OpenUser[][]
    step: ClassifyStep
}

export interface EndPayload extends Target {
    endings: Ending[]
    /** The ids of the requests that get no result, such as when the user may not read the record any more. */
    gone: string[]
}

export type Work =
    | { result: ClassifyResult; member: OpenUser }
    | { next: StepPayload; delayMs: number }

function resultFor({ option }: OpenUser, result: ClassifyResult, costUsd: number): ClassifyResult {
    if (result.error !== null) return { ...result, costUsd }
    return { ...result, option: { ...result.option, ...option }, costUsd }
}

/** One result for each user who is at the end, and one job for each group that goes on. */
export function worksOf({ app, collection, recordId, step: number, endings }: EndPayload): Work[] {
    return endings.flatMap(({ groups, step }): Work[] => {
        const members = groups.flat()
        if ('done' in step) {
            const costUsd = step.done.costUsd / members.length
            return members.map(member => ({
                member,
                result: resultFor(member, step.done, costUsd),
            }))
        }
        const { next, delayMs } = step
        return groups.map(group => ({
            next: {
                app,
                collection,
                recordId,
                ...next,
                step: number + 1,
                costUsd: (next.costUsd / members.length) * group.length,
                requests: group.map(({ request }) => request),
                firstOptions: Object.fromEntries(
                    group.flatMap(({ request, option }) => (option ? [[request, option]] : []))
                ),
            },
            delayMs,
        }))
    })
}
