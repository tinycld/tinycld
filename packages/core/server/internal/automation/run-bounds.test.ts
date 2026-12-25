import { evaluate, type Subject } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { MAX_PLAN_COST, memoryCost } from '@tinycld/core/server/internal/automation/memory-cost'
import {
    boundedResult,
    isTooLarge,
    shortSummary,
} from '@tinycld/core/server/internal/automation/run-bounds'
import type { ActionResult, Rule, RunPlan } from '@tinycld/core/server/internal/automation/runs'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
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
        rowSize: 0,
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
        // A plan with 3,750 of them filled the memory of a step
        expect(isTooLarge(withActions(1_250))).toBe(true)
        const withValues = (count: number): RunPlan => ({
            ...planWith(''),
            fields: [{ key: 'fields.x', label: 'X', type: 'text', value: Array(count).fill('v') }],
        })
        expect(isTooLarge(withValues(5_000))).toBe(false)
        expect(isTooLarge(withValues(12_000))).toBe(true)
    })

    const HELLO = { uid: 'a', ref: 'core:notify', params: { title: 'Hello' } }

    interface Given {
        actions?: object[]
        /** The value of a function of the package. */
        answer?: unknown
        cuts?: Map<string, string>
    }

    /** A rule of the organization, for a record with these texts. */
    function evaluated(
        texts: Record<string, string>,
        { actions = [HELLO], answer, cuts = new Map() }: Given = {}
    ) {
        const db = { aggregate: aggregateUsers(() => [{ id: 'ada', role: 'admin' }]) } as never
        const names = Object.keys(texts)
        const fields = Object.fromEntries(names.map(name => [name, { type: 'text' }]))
        const schema = { 'gadgets/notes': { fields } }
        const answers = async () => [{ key: 'a', label: 'A', type: 'text', value: answer }]
        const triggerParts = new Map(answer === undefined ? [] : [['changed', { fields: answers }]])
        const trigger = {
            ref: 'gadgets:changed',
            trigger: {
                id: 'changed',
                label: 'C',
                collection: 'gadgets/notes',
                on: 'create',
                fields: names,
            },
            entry: { parts: { schema, server: { db } }, triggerParts },
        }
        const subject = {
            trigger,
            cuts,
            record: { id: 'note', ...texts },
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
            actions,
        } as unknown as Rule
        return evaluate(rule, subject, db, {} as never)
    }

    const KIB_64 = 64 * 1024

    test('has the full text of 64 KiB, and the history a short one', async () => {
        const body = 'x'.repeat(KIB_64)
        const run = await evaluated({ body })
        expect(run).toMatchObject({ matched: true, error: null })
        expect(run?.plan?.fields).toEqual([
            { key: 'body', label: 'Body', type: 'text', value: body },
        ])
        expect(run?.summary).toEqual({ body: `${'x'.repeat(499)}…` })
    })

    test.each([
        ['Latin', 'x'.repeat(2_000_000), 'x'.repeat(KIB_64)],
        ['not Latin', '漢'.repeat(700_000), '漢'.repeat(21_845)],
        // The limit is inside a pair of surrogates
        ['of pairs', `x${'😀'.repeat(20_000)}`, `x${'😀'.repeat(16_383)}`],
    ])('has the first 64 KiB of a longer text, %s, with its length', async (_what, body, value) => {
        const run = await evaluated({ title: 'short', body })
        expect(run).toMatchObject({ matched: true, error: null })
        expect(run?.plan?.fields).toEqual([
            { key: 'title', label: 'Title', type: 'text', value: 'short' },
            { key: 'body', label: 'Body', type: 'text', value, cut: true, length: body.length },
        ])
        const size = 2 * body.length
        expect(run?.plan?.rowSize).toBe(size - (size % 10_000))
    })

    test('has less of each long text until it fits', async () => {
        const names = Array.from({ length: 20 }, (_, index) => `body${index}`)
        const long = '漢'.repeat(100_000)
        const run = await evaluated({
            title: 'short',
            ...Object.fromEntries(names.map(name => [name, long])),
        })
        const [title, ...texts] = run?.plan?.fields ?? []
        expect(title).toEqual({ key: 'title', label: 'Title', type: 'text', value: 'short' })
        expect(texts).toHaveLength(20)
        for (const text of texts) {
            expect(text).toMatchObject({ cut: true, length: 100_000, value: '漢'.repeat(10_922) })
        }
    })

    test('shares the start of a text with the other rules of the event', async () => {
        const cuts = new Map<string, string>()
        await evaluated({ body: 'x'.repeat(100_000) }, { cuts })
        expect([...cuts.values()]).toEqual(['x'.repeat(KIB_64)])
        cuts.set([...cuts.keys()][0] ?? '', 'of the first rule')
        const run = await evaluated({ body: 'x'.repeat(100_000) }, { cuts })
        expect(run?.plan?.fields).toMatchObject([{ value: 'of the first rule' }])
    })

    const text = 'x'.repeat(MAX_PLAN_COST)

    const actionsWith = (title: string) => [{ ...HELLO, params: { title } }]
    /** They fit alone, and not with the other values of a plan. */
    const ofPlanCost = 'x'.repeat((MAX_PLAN_COST - memoryCost(actionsWith(''))) / 2)

    test.each<[string, true | undefined, Given]>([
        ['its actions', true, { actions: actionsWith(text) }],
        ['its actions in a plan', true, { actions: actionsWith(ofPlanCost) }],
        // No row has it, so an action could not get the rest. The person who fills in a form chooses its size, and must
        // not turn off the rule of another person.
        ['the values of the package', undefined, { answer: text }],
    ])('ends the run with an error that says why when %s are too large', async (_what, isFailure, given) => {
        const run = await evaluated({ body: text }, given)
        expect(run?.isFailure).toBe(isFailure)
        expect(run).toMatchObject({
            matched: true,
            plan: null,
            error: 'The values of this record and the actions of this rule are too large together. No action was done.',
            summary: { body: `${'x'.repeat(499)}…` },
        })
    })
})
