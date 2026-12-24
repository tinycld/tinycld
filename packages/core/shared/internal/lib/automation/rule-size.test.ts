import {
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

test.each([
    ['200 actions', ruleOf(many(200)), ruleOf(many(201))],
    [
        '5,000 values',
        ruleOf([note(paramsOf(FREE_VALUES))]),
        ruleOf([note(paramsOf(FREE_VALUES + 1))]),
    ],
    ['65,536 characters', withText(FREE), withText(FREE + 1)],
    ['65,536 characters', withText(FREE - 1, 'rr'), withText(FREE, 'rr')],
])('the most is %s, and the text names this limit', (limit, most, tooLarge) => {
    expect(problemOfSize(most)).toBeNull()
    expect(sizeOfRule(most)).toBeLessThanOrEqual(LARGEST_SIZE)
    expect(problemOfSize(tooLarge)).toContain(`more than ${limit}`)
})

test('a character that JSON writes with more than one counts as these', () => {
    expect(problemOfSize(ruleOf([note({ title: '\n'.repeat(FREE / 2 + 1) })]))).toContain(
        'characters'
    )
})
