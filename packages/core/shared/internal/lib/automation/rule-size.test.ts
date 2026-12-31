import {
    checkedSize,
    countOf,
    LARGEST_SIZE,
    problemOfSize,
    RULE_LIMITS,
    sizeOf,
    sizeOfRule,
} from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { expect, test } from 'vitest'

const note = (params: Record<string, string> = {}, uid = 'a') => ({
    uid,
    ref: 'core:notify',
    params,
})
const ruleOf = (actions: unknown[], name = 'r') => ({
    name,
    trigger_config: {},
    conditions: { match: 'all', groups: [] },
    actions,
})
const many = (count: number, params = {}) =>
    Array.from({ length: count }, (_, index) => note(params, String(index)))
const paramsOf = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, '']))

test('counts each value and each key', () => {
    expect(countOf('abc', { de: [1, null, true, 'f'], g: {} })).toEqual({
        values: 8,
        characters: 7,
    })
    expect(countOf()).toEqual({ values: 0, characters: 0 })
    expect(sizeOf('abc', 1)).toBe(2 * 256 + 2 * 3)
})

test('a very deep value is no error', () => {
    let deep: unknown = 1
    for (let level = 0; level < 200_000; level++) deep = [deep]
    expect(countOf(deep).values).toBe(200_001)
})

test('a missing part has the size of an empty one', () => {
    const none = { name: 'r', trigger_config: null, conditions: null, actions: null }
    expect(sizeOfRule({ name: 'r' })).toBe(sizeOfRule(none))
})

/** The JSON of a rule with this title has `characters` more characters than with none. */
const withText = (characters: number, name = 'r') =>
    ruleOf([note({ title: 'x'.repeat(characters) })], name)
const lengthOf = ({ name, trigger_config, conditions, actions }: ReturnType<typeof ruleOf>) =>
    JSON.stringify([name, trigger_config, conditions, actions]).length
const FREE = RULE_LIMITS.characters - lengthOf(withText(0))
// 4 for the config, the conditions and their two values, 1 for the list, 4 for the action
const FREE_VALUES = RULE_LIMITS.values - 9

const { actions: MOST_ACTIONS } = RULE_LIMITS
const TOO_LONG =
    'This rule has 65,537 characters in all its texts together. A rule has at most 65,536. Make its texts at least 1 character shorter.'
test.each([
    [
        'This rule has 101 actions. A rule has at most 100. Remove some, or make a second rule.',
        ruleOf(many(MOST_ACTIONS)),
        ruleOf(many(MOST_ACTIONS + 1)),
    ],
    [
        'This rule has 1,501 values in its trigger, conditions and actions. A rule has at most 1,500. Remove some, or make a second rule.',
        ruleOf([note(paramsOf(FREE_VALUES))]),
        ruleOf([note(paramsOf(FREE_VALUES + 1))]),
    ],
    [TOO_LONG, withText(FREE), withText(FREE + 1)],
    [TOO_LONG, withText(FREE - 1, 'rr'), withText(FREE, 'rr')],
])('the text names the limit and what the rule has: %s', (text, most, tooLarge) => {
    expect(problemOfSize(most)).toBeNull()
    expect(sizeOfRule(most)).toBeLessThanOrEqual(LARGEST_SIZE)
    expect(checkedSize(most)).toEqual({ size: sizeOfRule(most) })
    expect(problemOfSize(tooLarge)).toBe(text)
})

test('a rough check never refuses a rule that is under the limits', () => {
    const isRefused = (rule: ReturnType<typeof ruleOf>) =>
        'problem' in checkedSize(rule, { isRough: true })
    const large = [
        ruleOf(many(MOST_ACTIONS)),
        ruleOf([note(paramsOf(FREE_VALUES))]),
        withText(FREE),
        // Over the limit by the marks of the JSON only
        withText(FREE + 1),
    ]
    expect(large.map(isRefused)).toEqual([false, false, false, false])
    const tooLarge = [
        ruleOf(many(MOST_ACTIONS + 1)),
        ruleOf([note(paramsOf(FREE_VALUES + 1))]),
        withText(RULE_LIMITS.characters),
    ]
    expect(tooLarge.map(isRefused)).toEqual([true, true, true])
    for (const rule of tooLarge) expect(problemOfSize(rule)).not.toBeNull()
})

test('the text of a very long rule says how much must go', () => {
    expect(problemOfSize(withText(1_000_000))).toMatch(
        /^This rule has 1,000,0\d\d characters .* at least 934,\d{3} characters shorter\.$/
    )
})

test('a rule with the most conditions and with 6 params in each action is under the limits', () => {
    const conditions = {
        match: 'all',
        groups: Array.from({ length: 20 }, () => ({
            match: 'all',
            conditions: Array.from({ length: 5 }, () => ({ field: 'f', op: 'is', value: 'v' })),
        })),
    }
    const rule = {
        name: 'r',
        trigger_config: { cron: '0 0 * * *' },
        conditions,
        actions: many(MOST_ACTIONS, paramsOf(6)),
    }
    expect(countOf(rule.trigger_config, rule.conditions, rule.actions).values).toBe(1_466)
    expect(problemOfSize(rule)).toBeNull()
})

test('a character that JSON writes with more than one counts as these', () => {
    expect(problemOfSize(ruleOf([note({ title: '\n'.repeat(FREE / 2 + 1) })]))).toContain(
        'characters'
    )
})
