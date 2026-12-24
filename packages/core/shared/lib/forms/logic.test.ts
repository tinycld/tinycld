import fixture from '@tinycld/core/shared/internal/lib/forms/fixtures/rules-fixture.json'
import jsonLogic, { type RulesLogic } from 'json-logic-js'
import { describe, expect, it } from 'vitest'
import { definitionSchema, type FormDefinition } from './definition'
import {
    applyDefaults,
    compileCondition,
    evaluate,
    evaluateExpression,
    type FormState,
    ruleFieldKeys,
} from './logic'

const def: FormDefinition = definitionSchema.parse(fixture.definition)
const ctx = fixture.context

function pick(state: FormState, expect_: Record<string, unknown>) {
    const out: Record<string, unknown> = {}
    const e = expect_ as {
        fields?: Record<string, unknown>
        pages?: Record<string, unknown>
        activeRules?: string[]
        setValues?: unknown
    }
    if (e.fields)
        out.fields = Object.fromEntries(Object.keys(e.fields).map(k => [k, state.fields[k]]))
    if (e.pages) out.pages = Object.fromEntries(Object.keys(e.pages).map(k => [k, state.pages[k]]))
    if (e.activeRules) out.activeRules = state.activeRules
    if (e.setValues) out.setValues = state.setValues
    return out
}

describe('evaluate against the shared fixture', () => {
    for (const c of fixture.cases) {
        it(c.name, () => {
            const state = evaluate(def, c.values, ctx)
            expect(pick(state, c.expect)).toEqual(c.expect)
        })
    }
})

describe('applyDefaults', () => {
    it('matches the fixture', () => {
        expect(applyDefaults(def, ctx)).toEqual(fixture.defaults)
    })
    it('addDays rolls the month by calendar date', () => {
        expect(
            evaluateExpression(
                { addDays: [{ today: [] }, 1] },
                { today: '2026-02-28', userId: 'u' }
            )
        ).toBe('2026-03-01')
    })
    it('me returns the user id', () => {
        expect(evaluateExpression({ me: [] }, ctx)).toBe('user_me')
    })
})

describe('the context of a user', () => {
    const ann = { today: '2026-02-28', userId: 'ann' }
    const bob = { today: '2030-12-31', userId: 'bob' }
    const both = { cat: [{ me: [] }, ' ', { addDays: [{ today: [] }, 1] }] }

    // A runtime of the server is kept for calls of other users
    it('stays in no operation after an evaluation', () => {
        expect(evaluateExpression({ me: [] }, ann)).toBe('ann')
        evaluate(def, {}, ann)
        expect(() => jsonLogic.apply({ me: [] } as unknown as RulesLogic)).toThrow('me')
        expect(() => jsonLogic.apply({ today: [] } as unknown as RulesLogic)).toThrow('today')
    })
    it('is the one of its own call, also with another call inside', () => {
        const values = {
            get other() {
                return evaluateExpression(both, bob)
            },
        }
        const expr = { cat: [{ var: 'other' }, ' and ', both] }
        expect(evaluateExpression(expr, ann, values)).toBe('bob 2031-01-01 and ann 2026-03-01')
    })
    it('is the one of its own call after a call that throws', () => {
        expect(() => evaluateExpression({ cat: [both, { nothing: [] }] }, ann)).toThrow('nothing')
        expect(evaluateExpression(both, bob)).toBe('bob 2031-01-01')
    })
    it('goes into an expression at each depth', () => {
        const isMine = { hasValue: [{ var: 'people' }, { me: [] }] }
        expect(evaluateExpression(isMine, ann, { people: ['bob', 'ann'] })).toBe(true)
        expect(evaluateExpression(isMine, bob, { people: ['ann'] })).toBe(false)
    })
    it('does not go into the data', () => {
        const typed = { me: [] }
        expect(evaluateExpression({ var: 'typed' }, ann, { typed })).toBe(typed)
        expect(evaluateExpression({ hasValue: [{ var: 'typed' }, 'ann'] }, ann, { typed })).toBe(
            false
        )
    })
})

describe('compileCondition', () => {
    it('compiles is to hasValue', () => {
        expect(compileCondition({ field: 'kind', op: 'is', value: 'bug' })).toEqual({
            hasValue: [{ var: 'kind' }, 'bug'],
        })
    })
    it('compiles is_any_of to anyOf', () => {
        expect(compileCondition({ field: 'kind', op: 'is_any_of', value: ['a', 'b'] })).toEqual({
            anyOf: [{ var: 'kind' }, ['a', 'b']],
        })
    })
    it('guards lt against an empty value', () => {
        expect(compileCondition({ field: 'n', op: 'lt', value: 5 })).toEqual({
            and: [{ '!': { isEmpty: [{ var: 'n' }] } }, { '<': [{ var: 'n' }, 5] }],
        })
    })
    it('compiles is_empty with the custom op', () => {
        expect(compileCondition({ field: 'kind', op: 'is_empty' })).toEqual({
            isEmpty: [{ var: 'kind' }],
        })
    })
})

describe('ruleFieldKeys', () => {
    const withRules = (rules: FormDefinition['rules']): FormDefinition => ({ ...def, rules })
    const rule = (key: string, fields: string[]): FormDefinition['rules'][number] => ({
        key,
        match: 'all',
        when: fields.map(field => ({ field, op: 'is_empty' as const })),
        actions: [{ action: 'hide', field: 'x' }],
    })

    it('lists the fields the rules read, sorted and unique', () => {
        const keys = ruleFieldKeys(
            withRules([rule('a', ['severity', 'area']), rule('b', ['severity'])])
        )
        expect(keys).toEqual(['area', 'severity'])
    })
    it('is empty for a definition with no rules', () => {
        expect(ruleFieldKeys(withRules([]))).toEqual([])
    })
})
