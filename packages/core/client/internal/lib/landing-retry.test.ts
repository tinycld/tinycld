import { nextStep } from '@tinycld/core/client/internal/lib/landing-retry'
import { expect, it } from 'vitest'

const FIRST = { isAnswered: true, failures: 0, isHere: true, isLeaving: false }
const LAST = { ...FIRST, failures: 2 }

it.each([
    ['the first failure', FIRST, { pauseMs: 1_000, failures: 1 }],
    ['the second failure', { ...FIRST, failures: 1 }, { pauseMs: 3_000, failures: 2 }],
    ['the last failure', LAST, 'document'],
    ['no server', { ...FIRST, isAnswered: false }, { pauseMs: 3_000, failures: 0 }],
    [
        'no server at the last failure',
        { ...LAST, isAnswered: false },
        { pauseMs: 3_000, failures: 2 },
    ],
    ['a user on another page', { ...LAST, isHere: false }, { pauseMs: 1_000, failures: 2 }],
    ['a page on its way', { ...LAST, isLeaving: true }, { pauseMs: 1_000, failures: 2 }],
] as const)('gives the step after %s', (_, state, step) => {
    expect(nextStep(state)).toEqual(step)
})
