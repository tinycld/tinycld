import {
    addCondition,
    addGroup,
    appendPlaceholder,
    compatibleActions,
    type DraftConditions,
    groupByPackage,
    mergeReorderedSubset,
    operatorLabel,
    operatorsForField,
    patchForOp,
    removeCondition,
    removeGroup,
    setGroupMatch,
    setTopMatch,
    updateCondition,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type {
    CatalogAction,
    CatalogField,
    CatalogTrigger,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { ALL_OPS } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { describe, expect, test } from 'vitest'

describe('the operators of a field', () => {
    test('a type that the client does not know has none', () => {
        const field = { key: 'f', label: 'F', type: 'color' } as unknown as CatalogField
        expect(operatorsForField(field)).toEqual([])
        expect(operatorsForField({ ...field, type: 'select' })).toEqual(['is', 'is_not'])
    })

    test('each has a label for a person', () => {
        for (const op of ALL_OPS) expect(operatorLabel(op)).not.toMatch(/_|^$/)
        expect(operatorLabel('from_a_newer_server')).toBe('from_a_newer_server')
    })
})

const NONE: DraftConditions = { match: 'all', groups: [] }
const TWO: DraftConditions = {
    match: 'all',
    groups: [
        {
            uid: 'g1',
            match: 'all',
            conditions: [
                { uid: 'c1', field: 'a', op: 'equals', value: '1' },
                { uid: 'c2', field: 'b', op: 'equals', value: '2' },
            ],
        },
        { uid: 'g2', match: 'all', conditions: [{ uid: 'c3', field: 'c', op: 'is_true' }] },
    ],
}
const uidsOf = ({ groups }: DraftConditions) =>
    groups.map(({ uid, conditions }) => [uid, conditions.map(condition => condition.uid)])

describe('the changes of the conditions', () => {
    test('a new group has one empty condition, and each has its own uid', () => {
        const { groups } = addGroup(addGroup(NONE))
        const uids = groups.flatMap(group => [group.uid, ...group.conditions.map(c => c.uid)])
        expect(new Set(uids).size).toBe(4)
        expect(groups[1]?.conditions).toMatchObject([{ field: '', op: '' }])
        expect(NONE.groups).toEqual([])
    })

    test('a condition goes in its group, changes and goes away, and the others stay', () => {
        expect(addCondition(TWO, 'g2').groups.map(group => group.conditions.length)).toEqual([2, 2])
        const changed = updateCondition(TWO, 'c2', { op: 'contains', value: 'x' })
        expect(changed.groups[0]?.conditions).toEqual([
            TWO.groups[0]?.conditions[0],
            { uid: 'c2', field: 'b', op: 'contains', value: 'x' },
        ])
        expect(changed.groups[1]).toEqual(TWO.groups[1])
        expect(uidsOf(removeCondition(TWO, 'c1'))).toEqual([
            ['g1', ['c2']],
            ['g2', ['c3']],
        ])
    })

    test('a group goes away with its last condition', () => {
        expect(uidsOf(removeCondition(TWO, 'c3'))).toEqual([['g1', ['c1', 'c2']]])
        expect(uidsOf(removeGroup(TWO, 'g1'))).toEqual([['g2', ['c3']]])
    })

    test('the match of one group and of all groups', () => {
        const { match, groups } = setGroupMatch(setTopMatch(TWO, 'any'), 'g2', 'any')
        expect([match, ...groups.map(group => group.match)]).toEqual(['any', 'all', 'any'])
    })

    test('another test keeps the value only when it is of the same kind', () => {
        const before = { uid: 'c', field: 'due', op: 'before', value: '2026-01-02' }
        expect(patchForOp(before, 'after')).toEqual({ op: 'after', value: '2026-01-02' })
        for (const op of ['within_last_days', 'is_empty']) {
            expect(patchForOp(before, op)).toEqual({ op, value: undefined })
        }
        const days = { ...before, op: 'within_last_days', value: 7 }
        expect(patchForOp(days, 'before')).toEqual({ op: 'before', value: undefined })
    })
})

const trigger: CatalogTrigger = {
    ref: 'gadgets:created',
    pkg: 'gadgets',
    label: 'A gadget is created',
    collection: 'gadgets/gadgets',
    fields: [],
}
const action = (id: string, given: Partial<CatalogAction>): CatalogAction => ({
    ref: `gadgets:${id}`,
    pkg: 'gadgets',
    label: id,
    kind: 'record-op',
    params: [],
    available: true,
    ...given,
})

describe('compatibleActions', () => {
    const actions = [
        action('send', { kind: 'native' }),
        action('later', { kind: 'native', available: false }),
        action('make', { collection: 'gadgets/gadgets', opType: 'create' }),
        action('move', { collection: 'gadgets/gadgets', opTarget: 'trigger-record' }),
        action('other', { collection: 'gadgets/parts', opTarget: 'trigger-record' }),
    ]
    const idsFor = (given: CatalogTrigger) =>
        compatibleActions({ triggers: [], actions }, given).map(({ label }) => label)

    test('an action on the record of the trigger needs a record of its collection', () => {
        expect(idsFor(trigger)).toEqual(['send', 'later', 'make', 'move'])
        expect(idsFor({ ...trigger, collection: 'gadgets/parts' })).toContain('other')
    })

    test('a trigger with no record has no such action', () => {
        const manual = { ref: 'core:manual', pkg: 'core', label: 'Run manually', fields: [] }
        expect(idsFor({ ...manual, synthetic: 'manual' })).toEqual(['send', 'later', 'make'])
    })
})

describe('groupByPackage', () => {
    const items = ['zeta', 'widgets', 'core', 'alpha', 'gadgets', 'widgets'].map(pkg => ({ pkg }))
    const namesFor = (order: string[]) => groupByPackage(items, order).map(([name]) => name)

    test('core, then the order of the user, then the packages with no page by name', () => {
        expect(namesFor(['widgets', 'gadgets'])).toEqual([
            'core',
            'widgets',
            'gadgets',
            'alpha',
            'zeta',
        ])
        expect(namesFor(['zeta', 'core'])[0]).toBe('core')
        expect(groupByPackage([], ['widgets'])).toEqual([])
    })

    test('a group keeps the order of its items', () => {
        const [, widgets] = groupByPackage(items, ['widgets'])
        expect(widgets).toEqual(['widgets', [{ pkg: 'widgets' }, { pkg: 'widgets' }]])
    })
})

test('a placeholder goes at the end of the text', () => {
    expect(appendPlaceholder('', 'subject')).toBe('{{subject}}')
    expect(appendPlaceholder('Re: ', 'fields.name')).toBe('Re: {{fields.name}}')
})

test('the rules that a panel does not show keep their places', () => {
    const all = ['a', 'b', 'c', 'd', 'e']
    expect(mergeReorderedSubset(all, ['d', 'b'])).toEqual(['a', 'd', 'c', 'b', 'e'])
    expect(mergeReorderedSubset(all, ['b', 'd'])).toEqual(all)
    expect(mergeReorderedSubset(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b'])
    // A row that another device deleted during the drag
    expect(mergeReorderedSubset(['a', 'b'], ['gone', 'b', 'a'])).toEqual(['b', 'a'])
})
