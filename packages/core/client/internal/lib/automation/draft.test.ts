import {
    addGroup,
    updateCondition,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import {
    draftOfRule,
    emptyDraft,
    isResultOfSave,
    isSameDraft,
    plainConditions,
    type Rule,
    rowOfDraft,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import { describe, expect, test } from 'vitest'

const CONDITIONS = {
    match: 'any',
    groups: [{ match: 'all', conditions: [{ field: 'subject', op: 'contains', value: 'x' }] }],
}
const ACTIONS = [
    { uid: 'a1', ref: 'core:notify', params: { title: 'Hello', urgent: true, count: 3 } },
    { uid: 'a2', ref: 'gadgets:move', params: { shelf: 'shelf-1' } },
]
const rule = (given: Partial<Rule> = {}) =>
    ({
        id: 'r1',
        name: 'Sorter',
        scope: 'personal',
        owner: 'ada',
        trigger_ref: 'gadgets:created',
        trigger_config: {},
        conditions: CONDITIONS,
        actions: ACTIONS,
        enabled: false,
        stop_processing: true,
        position: 4,
        ...given,
    }) as Rule

test('a stored rule is the result of a save when only the mark of a secret is different', () => {
    const hook = (secret: string, url = 'https://example.com') =>
        draftOfRule(
            rule({ actions: [{ uid: 'a1', ref: 'core:post-webhook', params: { url, secret } }] })
        )
    const now = hook(SAVED_SECRET)
    expect(isResultOfSave(now, hook('typed'))).toBe(true)
    expect(isResultOfSave(now, now)).toBe(true)
    expect(isResultOfSave(now, hook('typed', 'https://example.org'))).toBe(false)
    // This save took the secret away
    expect(isResultOfSave(now, hook(''))).toBe(false)
    expect(isResultOfSave(now, { ...hook('typed'), name: 'Other' })).toBe(false)
})

test('a draft with "any" and no group is what the server stores as "all"', () => {
    const stored = draftOfRule(rule({ conditions: { match: 'all', groups: [] } }))
    const sent = { ...stored, conditions: { match: 'any' as const, groups: [] } }
    expect(isResultOfSave(stored, sent)).toBe(true)
})

describe('a new draft', () => {
    test('is empty, or has what the caller gives', () => {
        const empty = { scope: 'org', name: '', trigger: '', actions: [] }
        expect(emptyDraft('org')).toMatchObject(empty)
        const preset = { trigger: 'core:form-submitted', triggerConfig: { form: 'f1' }, name: 'N' }
        expect(emptyDraft('org', preset)).toMatchObject(preset)
    })
})

describe('a stored rule', () => {
    test('comes back as it was, and the ids of its actions stay', () => {
        // The secret of an action belongs to its id
        expect(rowOfDraft(draftOfRule(rule()))).toEqual({
            name: 'Sorter',
            trigger_ref: 'gadgets:created',
            trigger_config: {},
            conditions: CONDITIONS,
            actions: ACTIONS,
            stop_processing: true,
        })
    })

    test('a save writes no state of the engine and no place', () => {
        const row = rowOfDraft(draftOfRule(rule()))
        for (const key of ['enabled', 'position', 'failed_runs', 'owner', 'scope']) {
            expect(row).not.toHaveProperty(key)
        }
    })

    test('keeps its schedule and its web form', () => {
        for (const config of [{ cron: '0 8 * * *' }, { form: 'f1' }]) {
            const draft = draftOfRule(rule({ trigger_config: config }))
            expect(rowOfDraft(draft).trigger_config).toEqual(config)
        }
    })

    test('opens also with values that this client does not know', () => {
        const strange = rule({
            trigger_config: null,
            conditions: 'none',
            actions: [null, { ref: 7 }, { ref: 'core:notify', params: { title: 'x', list: [1] } }],
        })
        expect(draftOfRule(strange)).toMatchObject({
            triggerConfig: {},
            conditions: { match: 'all', groups: [] },
            actions: [{ uid: expect.stringMatching(/./), params: { title: 'x' } }],
        })
        expect(draftOfRule(rule({ actions: { no: 'list' } })).actions).toEqual([])
    })

    test('keeps conditions that this client cannot read, until the user replaces them', () => {
        const later = { match: 'none', groups: [{ match: 'all', conditions: [] }] }
        for (const conditions of [later, 'none', []]) {
            const draft = draftOfRule(rule({ conditions }))
            expect(rowOfDraft({ ...draft, name: 'Other' }).conditions).toEqual(conditions)
            const replaced = { ...draft, conditions: { match: 'all' as const, groups: [] } }
            expect(rowOfDraft(replaced).conditions).toEqual({ match: 'all', groups: [] })
            expect(isSameDraft(draft, replaced)).toBe(false)
        }
        // No value is no condition, and not one that nobody can read
        expect(rowOfDraft(draftOfRule(rule({ conditions: null }))).conditions).toEqual({
            match: 'all',
            groups: [],
        })
    })
})

describe('the conditions of a save', () => {
    const only = (patch: object) => {
        const ast = addGroup({ match: 'all', groups: [] })
        const [condition] = ast.groups[0]?.conditions ?? []
        return plainConditions(updateCondition(ast, condition?.uid ?? '', patch)).groups[0]
            ?.conditions
    }

    test('have no id of the draft and no key without a value', () => {
        expect(Object.keys(only({ field: 'a', op: 'gt', value: undefined })?.[0] ?? {})).toEqual([
            'field',
            'op',
        ])
        expect(only({ field: 'a', op: 'gt', value: 0 })).toEqual([
            { field: 'a', op: 'gt', value: 0 },
        ])
    })

    test('a test with no value drops the old one, and an empty “equals” asks for an empty field', () => {
        expect(only({ field: 'a', op: 'is_true', value: 'old' })).toEqual([
            { field: 'a', op: 'is_true' },
        ])
        expect(only({ field: 'a', op: 'equals' })).toEqual([
            { field: 'a', op: 'equals', value: '' },
        ])
    })
})

test('two loads of one rule are the same draft, with the keys in any order', () => {
    const swapped = ACTIONS.map(({ uid, ref, params }) => ({
        params: Object.fromEntries(Object.entries(params).reverse()),
        ref,
        uid,
    }))
    const draft = draftOfRule(rule())
    expect(isSameDraft(draft, draftOfRule(rule({ actions: swapped })))).toBe(true)
    expect(isSameDraft(draft, { ...draft, name: 'Other' })).toBe(false)
    expect(isSameDraft(draft, { ...draft, actions: [...draft.actions].reverse() })).toBe(false)
    expect(isSameDraft(draft, { ...draft, scope: 'org' })).toBe(false)
})
