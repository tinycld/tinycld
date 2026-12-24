import { evaluate, type Subject } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { MAX_PLAN_COST, memoryCost } from '@tinycld/core/server/internal/automation/memory-cost'
import {
    boundedResult,
    isTooLarge,
    shortSummary,
} from '@tinycld/core/server/internal/automation/run-bounds'
import type { ActionResult, Rule, RunPlan } from '@tinycld/core/server/internal/automation/runs'
import { describe, expect, test } from 'vitest'

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

describe('the values in the history', () => {
    test('stay as they are when they are short', () => {
        const values = { name: 'a\r\nb', at: 5, isOn: false, none: null, tags: ['x', 'y'] }
        expect(shortSummary(values)).toEqual(values)
    })

    test('have 500 characters at most, and a mark where a text is cut', () => {
        expect(shortSummary({ a: 'x'.repeat(500), b: 'x'.repeat(501) })).toEqual({
            a: 'x'.repeat(500),
            b: `${'x'.repeat(499)}…`,
        })
    })

    test('are not cut inside a character', () => {
        const { a } = shortSummary({ a: `x${'😀'.repeat(600)}` })
        expect(a).toBe(`x${'😀'.repeat(498)}…`)
    })

    test('have 8 KiB at most together, and each cut has its mark', () => {
        const values = Object.fromEntries(
            Array.from({ length: 60 }, (_, index) => [`field${index}`, '漢'.repeat(400)])
        )
        const short = shortSummary({ ...values, id: 'abc' })
        expect(bytesOf(short)).toBeLessThanOrEqual(8 * 1024)
        expect(Object.keys(short)).toHaveLength(61)
        expect(Object.values(short).filter(value => String(value).endsWith('…'))).toHaveLength(60)
    })

    test('have the start of a long list, with a mark', () => {
        const { tags } = shortSummary({ tags: Array.from({ length: 5000 }, (_, n) => `tag${n}`) })
        expect(tags).toEqual(expect.arrayContaining(['tag0', '…']))
        expect(bytesOf(tags)).toBeLessThanOrEqual(8 * 1024)
    })
})

describe('the results of a run', () => {
    const failed = (message: string): ActionResult => ({ ref: 'a:b', status: 'error', message })

    test('have 500 characters at most in each text, and a mark where it is cut', () => {
        expect(boundedResult([], failed('x'.repeat(600)))).toEqual(failed(`${'x'.repeat(499)}…`))
        expect(boundedResult([], failed('short'))).toEqual(failed('short'))
        const ok = { ref: 'a:b', status: 'ok' } as const
        expect(boundedResult([], ok)).toEqual(ok)
    })

    test('have a limit together, and lose no result', () => {
        const results: ActionResult[] = []
        for (let index = 0; index < 1000; index++) {
            results.push(boundedResult(results, failed('漢'.repeat(500))))
        }
        const texts = results.map(({ message }) => message ?? '')
        expect(texts.join('').length).toBeLessThanOrEqual(66 * 1024)
        expect(texts.at(-1)).toBe('…')
    })
})

describe('the plan of a run', () => {
    const planWith = (text: string): RunPlan => ({
        trigger: 'gadgets:changed',
        owner: 'ada',
        depth: 0,
        evenIfOff: false,
        actions: [],
        fields: [{ key: 'body', label: 'Body', type: 'text', value: text }],
    })

    test.each(['x', '漢'])('is too large by its text of %s', char => {
        const most = (MAX_PLAN_COST - memoryCost(planWith(''))) / 2
        expect(isTooLarge(planWith(char.repeat(most)))).toBe(false)
        expect(isTooLarge(planWith(char.repeat(most + 1)))).toBe(true)
    })

    test('is too large by the length that a text has in JSON', () => {
        // It is `\u0001` there
        expect(isTooLarge(planWith('\u0001'.repeat(50_000)))).toBe(false)
        expect(isTooLarge(planWith('\u0001'.repeat(60_000)))).toBe(true)
    })

    test('is too large by the number of its small actions or values', () => {
        const withActions = (count: number): RunPlan => ({
            ...planWith(''),
            actions: Array(count).fill({ uid: 'a', ref: 'core:notify', params: { title: 'x' } }),
        })
        expect(isTooLarge(withActions(1_000))).toBe(false)
        // These took 3,750 actions to fill the memory of a step
        expect(isTooLarge(withActions(1_250))).toBe(true)
        const withValues = (count: number): RunPlan => ({
            ...planWith(''),
            fields: [{ key: 'fields.x', label: 'X', type: 'text', value: Array(count).fill('v') }],
        })
        expect(isTooLarge(withValues(5_000))).toBe(false)
        expect(isTooLarge(withValues(12_000))).toBe(true)
    })

    /** A rule of the organization, for a record with this text. */
    function evaluated(body: string) {
        const user = { id: 'ada', role: 'admin' }
        const db = { get: async () => user } as never
        const schema = { 'gadgets/notes': { fields: { body: { type: 'text' } } } }
        const trigger = {
            ref: 'gadgets:changed',
            trigger: {
                id: 'changed',
                label: 'C',
                collection: 'gadgets/notes',
                on: 'create',
                fields: ['body'],
            },
            entry: { parts: { schema, server: { db } }, triggerParts: new Map() },
        }
        const subject = {
            trigger,
            record: { id: 'note', body },
            isDeleted: false,
            changed: [],
            owners: new Set(),
            depth: 0,
            evenIfOff: false,
        } as unknown as Subject
        const rule = {
            id: 'rule',
            name: 'A',
            scope: 'org',
            owner: 'ada',
            enabled: true,
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Hello' } }],
        } as unknown as Rule
        return evaluate(rule, subject, db, {} as never)
    }

    test('has the full text, and the history a short one', async () => {
        const body = 'x'.repeat(100_000)
        const run = await evaluated(body)
        expect(run).toMatchObject({ matched: true, error: null })
        expect(run?.plan?.fields?.map(({ value }) => value)).toEqual([body])
        expect(run?.summary).toEqual({ body: `${'x'.repeat(499)}…` })
    })

    test('ends the run with an error that says why when it is too large', async () => {
        const run = await evaluated('x'.repeat(MAX_PLAN_COST))
        expect(run).toMatchObject({
            matched: true,
            plan: null,
            isFailure: true,
            error: 'The values of this record and the actions of this rule are too large together. No action was done.',
            summary: { body: `${'x'.repeat(499)}…` },
        })
    })
})
