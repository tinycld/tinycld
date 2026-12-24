import {
    removalNews,
    rulesNotMoved,
    workOf,
    workTitle,
} from '@tinycld/core/client/internal/lib/members/handover'
import { expect, test } from 'vitest'

const INSTALLED = [
    { name: 'core', nav: null },
    { name: 'widgets', nav: { label: 'Widgets' } },
    { name: 'gadgets', nav: { label: 'A gadget' } },
    { name: 'plain', nav: null },
]
const NOTHING = { reassigned: {}, packages: {} }
const ofCore = (core: Record<string, number>) => ({ reassigned: {}, packages: { core } })

test('each count of a package that is not zero shows with its name as words', () => {
    const answer = {
        reassigned: { 'widgets/spare_parts.owner': 3, 'plain/rows.owner': 1 },
        packages: {
            widgets: { boxesHandedOver: 4, keysMoved: 0 },
            gadgets: { toolsClosed: 1 },
        },
    }
    const rows = workOf(answer, INSTALLED).map(({ name, label, counts }) => [
        name,
        label,
        ...counts.map(row => `${row.label} ${row.count}`),
    ])
    expect(rows).toEqual([
        ['gadgets', 'A gadget', 'Tools closed 1'],
        ['plain', 'plain', 'Rows 1'],
        ['widgets', 'Widgets', 'Spare parts 3', 'Boxes handed over 4'],
    ])
})

test('the title says "no work" only when all counts are zero', () => {
    expect(workTitle(NOTHING)).toContain('owns no work')
    expect(workTitle(ofCore({ orgRulesMoved: 0, personalRulesOff: 0 }))).toContain('owns no work')
    expect(workTitle(ofCore({ orgRulesNotMoved: 2, orgRulesOff: 1 }))).toContain('No records go')
    expect(workTitle(ofCore({ orgRulesMoved: 1 }))).toContain('What the removal does')
    const ofPackage = { reassigned: {}, packages: { widgets: { boxesHandedOver: 1 } } }
    expect(workTitle(ofPackage)).toContain('What the removal does')
})

test('the rules that the new owner cannot have are not in the counts', () => {
    const answer = ofCore({ orgRulesNotMoved: 5, orgRulesMoved: 0 })
    expect(workOf(answer, INSTALLED)).toEqual([])
    expect(rulesNotMoved(answer)).toBe(5)
    expect(rulesNotMoved(NOTHING)).toBe(0)
})

test('the manager reads which rules went off, and that the work changed after the count', () => {
    const parts = { reassigned: { 'widgets/parts.owner': 2 }, packages: {} }
    expect(removalNews('Ada', parts, null)).toBeNull()
    expect(removalNews('Ada', parts, parts)).toBeNull()
    expect(removalNews('Ada', parts, NOTHING)).toBe(
        'The work changed after the count. The removal did this: Parts: 2.'
    )
    expect(removalNews('Ada', NOTHING, parts)).toContain('did this: nothing.')
    expect(removalNews('Ada', ofCore({ personalRulesOff: 1 }), null)).toBe(
        '1 rule of Ada went off.'
    )
    expect(removalNews('Ada', ofCore({ personalRulesOff: 1, orgRulesOff: 2 }), null)).toBe(
        '3 rules of Ada went off.'
    )
})
