import type { Decision } from '@tinycld/core/server/internal/classifier/answer'
import {
    afterAnswer,
    afterPackageError,
    FIRST_STEP,
    type StepRules,
    type StepState,
} from '@tinycld/core/server/internal/classifier/steps'
import { describe, expect, test } from 'vitest'

const RULES: StepRules = {
    fullThreshold: 0.7,
    autoActionThreshold: 0.9,
    needsFull: false,
}

function answer(confidence: number, autoAction = false): Decision {
    const option = { id: 'id', label: 'label', name: 'Junk', assignWhen: 'Spam', autoAction }
    return {
        label: 'Junk',
        option,
        confidence,
        probabilities: { Junk: 1, Reply: 0 },
        argmaxMismatch: false,
        model: 'a model',
    }
}

describe('the step after a request that failed', () => {
    test.each([
        [0, 500],
        [3_000, 3_000],
    ])('waits as long as the provider says, %d ms, and at least half a second', (wait, delayMs) => {
        const failure = { error: 'provider_unavailable', retryAfterMs: wait } as const
        expect(afterAnswer(FIRST_STEP, failure, 1, RULES)).toEqual({
            next: { ...FIRST_STEP, isRepeat: true, costUsd: 1 },
            delayMs,
        })
    })

    test('is the end after a second failure', () => {
        const failure = { error: 'provider_unavailable', retryAfterMs: 0 } as const
        const repeat = { ...FIRST_STEP, isRepeat: true, costUsd: 1 }
        expect(afterAnswer(repeat, failure, 2, RULES)).toEqual({
            done: { error: 'provider_unavailable', costUsd: 3 },
        })
    })
})

describe('the step after an error of the package', () => {
    test('is the same one four times, each time after a longer wait, and then the end', () => {
        const waits: number[] = []
        let step = afterPackageError({ ...FIRST_STEP, costUsd: 1 })
        while ('next' in step) {
            waits.push(step.delayMs)
            step = afterPackageError(step.next)
        }
        expect(waits).toEqual([10_000, 20_000, 40_000, 80_000])
        expect(step).toEqual({ done: { error: 'package_failed', costUsd: 1 } })
    })

    test('has all its tries again after a request', () => {
        const failed = { ...FIRST_STEP, failures: 4 }
        const step = afterAnswer(failed, answer(0.1), 1, RULES)
        expect(step).toMatchObject({ next: { stage: 'full', failures: 0 } })
    })
})

describe('the step after an answer', () => {
    const stageAfter = (decision: Decision, needsFull: boolean) => {
        const step = afterAnswer(FIRST_STEP, decision, 1, { ...RULES, needsFull })
        return 'next' in step ? step.next.stage : 'end'
    }

    test('sends the full text for an answer that is not sure', () => {
        const first = answer(0.69)
        expect(afterAnswer(FIRST_STEP, first, 1, RULES)).toEqual({
            next: { stage: 'full', isRepeat: false, failures: 0, first, costUsd: 1 },
            delayMs: 0,
        })
        expect(stageAfter(answer(0.7), false)).toBe('end')
    })

    test('sends it before an automatic action only when the package needs it', () => {
        expect(stageAfter(answer(0.89, true), false)).toBe('end')
        expect(stageAfter(answer(0.89, true), true)).toBe('full')
        expect(stageAfter(answer(0.89, false), true)).toBe('end')
        expect(stageAfter(answer(0.9, true), true)).toBe('end')
    })

    test('is the end in the second stage, also when the answer is not sure', () => {
        const full: StepState = {
            stage: 'full',
            isRepeat: false,
            failures: 0,
            first: answer(0.3),
            costUsd: 1,
        }
        expect(afterAnswer(full, answer(0.2), 2, RULES)).toMatchObject({
            done: { confidence: 0.2, stage: 'full', costUsd: 3, error: null },
        })
    })
})
