import type { Decision } from '@tinycld/core/server/internal/classifier/answer'
import { chunksOf, USERS_AT_ONCE } from '@tinycld/core/server/internal/classifier/chunks'
import { MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'
import { FIRST_STEP } from '@tinycld/core/server/internal/classifier/steps'
import {
    type EndPayload,
    type OpenUser,
    worksOf,
} from '@tinycld/core/server/internal/classifier/works'
import { expect, test } from 'vitest'

const decision: Decision = {
    label: 'Junk',
    option: { id: 'of a', label: 'label of a', name: 'Junk', assignWhen: 'Spam', autoAction: true },
    confidence: 0.4,
    probabilities: { Junk: 1, Reply: 0 },
    argmaxMismatch: false,
    model: 'a model',
}
const member = (id: string): OpenUser => ({
    request: `request of ${id}`,
    user: id,
    option: { id: `of ${id}`, label: `label of ${id}`, autoAction: false },
})
const users = Array.from({ length: MOST_USERS }, (_, index) => member(`u${index}`))
const payloadOf = (endings: EndPayload['endings']): EndPayload => ({
    app: 'widgets',
    collection: 'widgets/parts',
    recordId: 'r',
    step: 3,
    endings,
    gone: [],
})

test('no transaction starts more than ten jobs, also with the most users', () => {
    const done = { ...decision, stage: 'metadata', costUsd: 1, error: null } as const
    for (const ending of [
        { groups: [users], step: { done } },
        { groups: users.map(user => [user]), step: { next: FIRST_STEP, delayMs: 0 } },
    ]) {
        const works = worksOf(payloadOf([ending]))
        expect(works).toHaveLength(50)
        const parts = chunksOf(works, USERS_AT_ONCE)
        expect(parts.map(part => part.length)).toEqual([10, 10, 10, 10, 10])
    }
})

test('each user gets the own option and an equal part of the cost', () => {
    const done = { ...decision, stage: 'full', costUsd: 1, error: null } as const
    const members = [member('a'), member('b')]
    expect(worksOf(payloadOf([{ groups: [members], step: { done } }]))).toEqual(
        members.map(each => ({
            member: each,
            result: { ...done, costUsd: 0.5, option: { ...decision.option, ...each.option } },
        }))
    )
})

test('each group goes on with its part of the cost and the options of its users', () => {
    const next = { ...FIRST_STEP, stage: 'full', first: decision, costUsd: 3 } as const
    const groups = [[member('a'), member('b')], [member('c')]]
    const works = worksOf(payloadOf([{ groups, step: { next, delayMs: 500 } }]))
    expect(works).toMatchObject([
        {
            next: { requests: ['request of a', 'request of b'], step: 4, costUsd: 2 },
            delayMs: 500,
        },
        {
            next: {
                requests: ['request of c'],
                step: 4,
                costUsd: 1,
                first: decision,
                firstOptions: { 'request of c': { id: 'of c' } },
            },
        },
    ])
})
