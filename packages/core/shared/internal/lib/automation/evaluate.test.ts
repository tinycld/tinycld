import {
    type ConditionsAst,
    type ExposedFields,
    evaluateConditions,
    type FoldedTexts,
    TooSlowError,
} from '@tinycld/core/shared/internal/lib/automation/evaluate'
import { OPERATORS_BY_TYPE } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { ConditionOp, FieldType } from '@tinycld/core/shared/lib/automation/types'
import { describe, expect, it, vi } from 'vitest'

type Condition = ConditionsAst['groups'][number]['conditions'][number]

const DAY = 86_400_000
const now = Date.UTC(2026, 11, 23, 12)

function cond(field: string, op: ConditionOp, value?: Condition['value']): Condition {
    return { field, op, value }
}

function one(field: string, op: ConditionOp, value?: Condition['value']): ConditionsAst {
    return { match: 'all', groups: [{ match: 'all', conditions: [cond(field, op, value)] }] }
}

function record(entries: Record<string, [FieldType, unknown]>): ExposedFields {
    return new Map(Object.entries(entries).map(([key, [type, value]]) => [key, { type, value }]))
}

const fields = record({
    subject: ['text', 'Invoice #42 attached'],
    sender: ['text', 'billing@ACME.com'],
    flagged: ['boolean', true],
    size: ['number', 1500],
    happened: ['date', now - 2 * DAY],
    tags: ['select', ['a', 'c']],
})

const holds = (field: string, op: ConditionOp, value?: Condition['value']) =>
    evaluateConditions(one(field, op, value), fields, now)

/** One field of the type, with this value. */
const check = (type: FieldType, have: unknown, op: ConditionOp, want?: Condition['value']) =>
    evaluateConditions(one('f', op, want), record({ f: [type, have] }), now)

describe('the operators on a record', () => {
    it.each<[string, string, ConditionOp, Condition['value'], boolean]>([
        ['contains, any case', 'subject', 'contains', 'invoice', true],
        ['contains miss', 'subject', 'contains', 'receipt', false],
        ['not_contains', 'subject', 'not_contains', 'receipt', true],
        ['equals, any case', 'sender', 'equals', 'Billing@acme.com', true],
        ['starts_with', 'subject', 'starts_with', 'invoice #', true],
        ['eq', 'size', 'eq', 1500, true],
        ['eq with a text that is half a number', 'size', 'eq', '1500abc', false],
        ['neq', 'size', 'neq', 1500, false],
        ['gt', 'size', 'gt', 1000, true],
        ['lt', 'size', 'lt', 1000, false],
        ['is_true', 'flagged', 'is_true', undefined, true],
        ['is_false', 'flagged', 'is_false', undefined, false],
        ['within_last_days hit', 'happened', 'within_last_days', 7, true],
        ['within_last_days miss', 'happened', 'within_last_days', 1, false],
        ['is, one of many', 'tags', 'is', 'c', true],
        ['is, none of many', 'tags', 'is', 'b', false],
        ['is_not', 'tags', 'is_not', 'b', true],
        ['is_empty miss', 'subject', 'is_empty', undefined, false],
    ])('%s', (_name, field, op, value, want) => {
        expect(holds(field, op, value)).toBe(want)
    })

    it('does not match an operator that it does not know', () => {
        expect(holds('subject', 'regex' as ConditionOp, '.*')).toBe(false)
    })
})

describe('each operator of each type', () => {
    type Case = [ConditionOp, unknown, Condition['value'], boolean]
    const cases: Record<FieldType, Case[]> = {
        text: [
            ['contains', 'Invoice 4', 'voice', true],
            ['contains', '', 'voice', false],
            ['contains', null, 'voice', false],
            ['not_contains', 'Invoice 4', 'voice', false],
            ['not_contains', '', 'voice', true],
            ['not_contains', null, 'voice', true],
            ['equals', 'Open', 'open', true],
            ['equals', '', 'open', false],
            ['equals', null, '', true],
            ['starts_with', 'invoice 4', 'INV', true],
            ['starts_with', 'my invoice', 'inv', false],
            ['starts_with', null, 'inv', false],
        ],
        number: [
            ['eq', 9, 9, true],
            ['eq', 9, '9.0', true],
            ['eq', 9, '5x', false],
            ['eq', null, 0, false],
            ['neq', 9, 5, true],
            ['neq', 9, '5x', false],
            ['neq', null, 0, true],
            ['neq', null, '5x', false],
            ['gt', 9, '-1e1', true],
            ['gt', 9, '5x', false],
            ['gt', 9, '', false],
            ['gt', 9, ' 5', false],
            ['gt', 9, '0x5', false],
            ['gt', 9, 'Infinity', false],
            ['gt', 9, true, false],
            ['gt', null, -1, false],
            ['lt', 9, '10', true],
            ['lt', 9, 'ten', false],
            ['lt', null, 1, false],
        ],
        boolean: [
            ['is_true', true, undefined, true],
            ['is_true', false, undefined, false],
            ['is_true', null, undefined, false],
            ['is_false', false, undefined, true],
            ['is_false', true, undefined, false],
            ['is_false', null, undefined, true],
        ],
        date: [
            ['before', Date.UTC(2026, 7, 10, 23), '2026-08-11', true],
            ['before', Date.UTC(2026, 7, 11), '2026-08-11', false],
            ['before', null, '2026-08-11', false],
            ['before', 0, '2026-02-30', false],
            ['before', 0, 'tomorrow', false],
            ['before', 0, '2026-8-11', false],
            ['before', 0, '2026-08-11 00:00:00.000Z', false],
            ['before', 0, 20260811, false],
            ['after', Date.UTC(2026, 7, 11, 1), '2026-08-11', true],
            ['after', Date.UTC(2026, 7, 11), '2026-08-11', false],
            ['after', Date.UTC(2026, 7, 11, 13), '2026-08-11T15:00:00+02:00', false],
            ['after', Date.UTC(2026, 7, 11, 13, 1), '2026-08-11T15:00:00+02:00', true],
            ['after', Date.UTC(2026, 7, 11, 15, 0, 0, 400), '2026-08-11T15:00:00.500Z', false],
            ['after', Date.UTC(2026, 7, 11, 15, 0, 0, 600), '2026-08-11T15:00:00.500Z', true],
            ['after', Date.UTC(2026, 7, 11, 16), '2026-08-11T15:00:00-02:00', false],
            ['after', Date.UTC(2026, 7, 11, 17, 1), '2026-08-11T15:00:00-02:00', true],
            ['after', null, '2000-01-01', false],
            ['after', now, '2026-13-01', false],
            ['within_last_days', now, 7, true],
            ['within_last_days', now - 6 * DAY, '7', true],
            ['within_last_days', now - 7 * DAY, 7, false],
            ['within_last_days', now - DAY / 200, 0.01, true],
            ['within_last_days', now + DAY, 7, false],
            ['within_last_days', now - DAY, -7, false],
            ['within_last_days', now, 'week', false],
            ['within_last_days', null, 7, false],
        ],
        relation: [
            ['is', 'u1', 'u1', true],
            ['is', 'u1', 'U1', false],
            ['is', ['u1', 'u2'], 'u2', true],
            ['is', null, 'u1', false],
            ['is', null, '', false],
            ['is_not', 'u1', 'u2', true],
            ['is_not', 'u1', 'u1', false],
            ['is_not', null, 'u1', true],
            ['is_empty', null, undefined, true],
            ['is_empty', '', undefined, true],
            ['is_empty', [], undefined, true],
            ['is_empty', 'u1', undefined, false],
        ],
        select: [
            ['is', 'open', 'open', true],
            ['is', 'open', 'closed', false],
            ['is', null, 'open', false],
            ['is_not', 'open', 'closed', true],
            ['is_not', null, 'open', true],
        ],
    }

    it('has a case for each operator of each type', () => {
        for (const [type, ops] of Object.entries(OPERATORS_BY_TYPE)) {
            const tested = new Set(cases[type as FieldType].map(([op]) => op))
            expect([...tested].sort()).toEqual([...ops].sort())
        }
    })

    describe.each(Object.entries(cases))('%s', (type, list) => {
        it.each(list)('%s: %j against %j is %s', (op, have, want, result) => {
            expect(check(type as FieldType, have, op, want)).toBe(result)
        })
    })

    // Stored JSON has no `undefined`: a lost value is often null
    // Each value is in a row of its own: `it.each` spreads a row that is an array
    it.each([
        [undefined],
        [null],
        [[]],
        [{}],
    ])('does not match a condition that has lost its value: %j', lost => {
        const matched: string[] = []
        for (const [type, list] of Object.entries(cases)) {
            for (const [op, have, want] of list) {
                if (want === undefined) continue
                if (check(type as FieldType, have, op, lost as Condition['value'])) {
                    matched.push(`${type} ${op} on ${JSON.stringify(have)}`)
                }
            }
        }
        expect(matched).toEqual([])
    })
})

describe('groups', () => {
    const hit = cond('subject', 'contains', 'invoice')
    const miss = cond('subject', 'contains', 'receipt')
    const anyGroup = { match: 'any' as const, conditions: [miss, hit] }
    const allGroup = { match: 'all' as const, conditions: [hit, miss] }

    it('combines the conditions of a group and the groups', () => {
        expect(evaluateConditions({ match: 'all', groups: [anyGroup] }, fields, now)).toBe(true)
        expect(
            evaluateConditions({ match: 'all', groups: [anyGroup, allGroup] }, fields, now)
        ).toBe(false)
        expect(
            evaluateConditions({ match: 'any', groups: [anyGroup, allGroup] }, fields, now)
        ).toBe(true)
        expect(evaluateConditions({ match: 'any', groups: [allGroup] }, fields, now)).toBe(false)
    })

    // A field can hold a long mail, and a rule can have 100 conditions
    it('reads the text of a field one time for a record', () => {
        const read = vi.fn(() => 'A Long Text')
        const long = record({ body: ['text', { toString: read }] })
        const conditions = (['contains', 'starts_with', 'equals'] as const).map(op =>
            cond('body', op, 'none')
        )
        const group = { match: 'any' as const, conditions }
        const ast: ConditionsAst = { match: 'any', groups: [group, group] }
        expect(evaluateConditions(ast, long, now)).toBe(false)
        expect(read).toHaveBeenCalledTimes(1)
        expect(evaluateConditions(one('body', 'contains', 'LONG'), long, now)).toBe(true)
    })

    it('makes the lower case of a text one time for all the rules that share it', () => {
        const read = vi.fn(() => 'A Long Text')
        const value = { toString: read }
        const made: FoldedTexts = new Map()
        const matches = (fields: ExposedFields, want: string) =>
            evaluateConditions(one('body', 'contains', want), fields, now, undefined, made)
        expect(matches(record({ body: ['text', value] }), 'LONG')).toBe(true)
        expect(matches(record({ body: ['text', value] }), 'none')).toBe(false)
        expect(read).toHaveBeenCalledTimes(1)
        // The same key, with what another person sees
        expect(matches(record({ body: ['text', 'Other'] }), 'long')).toBe(false)
        expect(matches(record({ body: ['text', 'Other'] }), 'other')).toBe(true)
        expect(matches(record({}), 'other')).toBe(false)
    })

    it('stops when it is late, before each condition', () => {
        const isLate = vi.fn(() => isLate.mock.calls.length > 2)
        const ast: ConditionsAst = {
            match: 'any',
            groups: [{ match: 'any', conditions: [miss, miss, hit] }],
        }
        expect(() => evaluateConditions(ast, fields, now, isLate)).toThrow(TooSlowError)
        expect(evaluateConditions(ast, fields, now, () => false)).toBe(true)
    })

    // One search in a very long text can take longer than all the time that a rule has
    it('stops in the search of a long text', () => {
        const long = record({ body: ['text', 'x'.repeat(1_000_000)] })
        const isLate = vi.fn(() => isLate.mock.calls.length > 5)
        const search = () => evaluateConditions(one('body', 'contains', 'y'), long, now, isLate)
        expect(search).toThrow(TooSlowError)
    })

    it('finds a value at each place of a long text', () => {
        const want = 'Needle€'
        const length = 40_000
        for (let at = 0; at <= length; at += at > 16_300 && at < 16_400 ? 1 : 97) {
            const text = `${'x'.repeat(at)}${want}${'x'.repeat(length - at)}`
            const long = record({ body: ['text', text] })
            expect(evaluateConditions(one('body', 'contains', want), long, now), `${at}`).toBe(true)
            expect(evaluateConditions(one('body', 'not_contains', want), long, now)).toBe(false)
        }
        const none = record({ body: ['text', 'x'.repeat(length)] })
        expect(evaluateConditions(one('body', 'contains', want), none, now)).toBe(false)
    })

    it('matches a group with no conditions', () => {
        const empty = { match: 'any' as const, conditions: [] }
        expect(evaluateConditions({ match: 'all', groups: [empty] }, fields, now)).toBe(true)
    })

    it('matches with no groups, also with no record', () => {
        expect(evaluateConditions({ match: 'all', groups: [] }, null, now)).toBe(true)
        expect(evaluateConditions({ match: 'any', groups: [] }, fields, now)).toBe(true)
    })
})

describe('what a condition cannot read', () => {
    it('does not match with no record', () => {
        for (const [type, ops] of Object.entries(OPERATORS_BY_TYPE)) {
            for (const op of ops) {
                expect(evaluateConditions(one(type, op, 'x'), null, now)).toBe(false)
            }
        }
        const noConditions: ConditionsAst = {
            match: 'all',
            groups: [{ match: 'all', conditions: [] }],
        }
        expect(evaluateConditions(noConditions, null, now)).toBe(false)
    })

    // A match or no match on such a field would tell its value
    it('does not match a field that is not exposed, with any operator', () => {
        for (const op of Object.values(OPERATORS_BY_TYPE).flat()) {
            expect(holds('tokenKey', op, 'secret')).toBe(false)
        }
        expect(holds('hidden', 'is_empty')).toBe(false)
        expect(holds('fields.gone', 'is_empty')).toBe(false)
        expect(holds('constructor', 'is_not', 'x')).toBe(false)
    })
})
