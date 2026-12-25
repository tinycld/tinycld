import {
    draftsNote,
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
    const none = { orgRulesMoved: 0, personalRulesStopped: 0 }
    expect(workTitle(ofCore(none))).toContain('owns no work')
    expect(workTitle(ofCore({ orgRulesNotMoved: 2, orgRulesOff: 1 }))).toContain('No records go')
    expect(workTitle(ofCore({ orgRulesMoved: 1 }))).toContain('What the removal does')
    const ofPackage = { reassigned: {}, packages: { widgets: { boxesHandedOver: 1 } } }
    expect(workTitle(ofPackage)).toContain('What the removal does')
})

test('the counts of the reports have their own labels, and only a moved report is work that moves', () => {
    const answer = ofCore({ reportsMoved: 1, reportSharesRemoved: 2, draftsKept: 3 })
    const [core] = workOf(answer, INSTALLED)
    expect(core?.counts.map(({ label, count }) => `${label} ${count}`)).toEqual([
        'Reports that go to an owner or an admin 1',
        'Shares of reports that end 2',
        'Shared report drafts that stay with the person who leaves 3',
    ])
    expect(workTitle(answer)).toContain('What the removal does')
    expect(workTitle(ofCore({ reportSharesRemoved: 1, draftsKept: 1 }))).toContain('No records go')
})

test('the manager reads how many reports went to another person, and how many drafts stayed', () => {
    expect(removalNews('Ada', ofCore({ reportsMoved: 1, draftsKept: 4 }), null)).toBe(
        '1 report of Ada went to an owner or an admin. 4 shared report drafts of Ada stayed.'
    )
    expect(removalNews('Ada', ofCore({ draftsRemoved: 1, draftsKept: 1 }), null)).toBe(
        '1 report draft of Ada that was not shared is deleted. 1 shared report draft of Ada stayed.'
    )
    expect(removalNews('Ada', ofCore({ draftsRemoved: 3 }), null)).toBe(
        '3 report drafts of Ada that were not shared are deleted.'
    )
    expect(removalNews('Ada', ofCore({ reportsMoved: 2, personalRulesStopped: 1 }), null)).toBe(
        '1 rule of Ada stopped. 2 reports of Ada went to an owner or an admin.'
    )
    expect(removalNews('Ada', ofCore({ reportsMoved: 0, draftsKept: 0 }), null)).toBeNull()
})

test('the dialog counts the drafts that the removal deletes, and says nothing with none', () => {
    expect(draftsNote(ofCore({ draftsRemoved: 3, reportsMoved: 1 }))).toBe(
        '3 report drafts that are not shared will be deleted.'
    )
    expect(draftsNote(ofCore({ draftsRemoved: 1 }))).toBe(
        '1 report draft that is not shared will be deleted.'
    )
    expect(draftsNote(ofCore({ draftsRemoved: 0 }))).toBeNull()
    expect(draftsNote(NOTHING)).toBeNull()
})

test('the rules that the new owner cannot have are not in the counts', () => {
    const answer = ofCore({ orgRulesNotMoved: 5, orgRulesMoved: 0 })
    expect(workOf(answer, INSTALLED)).toEqual([])
    expect(rulesNotMoved(answer)).toBe(5)
    expect(rulesNotMoved(NOTHING)).toBe(0)
})

test('the manager reads how many rules stopped, and that the work changed after the count', () => {
    const parts = { reassigned: { 'widgets/parts.owner': 2 }, packages: {} }
    expect(removalNews('Ada', parts, null)).toBeNull()
    expect(removalNews('Ada', parts, parts)).toBeNull()
    expect(removalNews('Ada', parts, NOTHING)).toBe(
        'The work changed after the count. The removal did this: Parts: 2.'
    )
    expect(removalNews('Ada', NOTHING, parts)).toContain('did this: nothing.')
    // A job turns the personal ones off later
    expect(removalNews('Ada', ofCore({ personalRulesStopped: 1 }), null)).toBe(
        '1 rule of Ada stopped.'
    )
    expect(removalNews('Ada', ofCore({ personalRulesStopped: 1, orgRulesOff: 2 }), null)).toBe(
        '3 rules of Ada stopped.'
    )
    const [ofRules] = workOf(ofCore({ personalRulesStopped: 1 }), INSTALLED)
    expect(ofRules?.counts).toMatchObject([{ label: 'Personal rules that stop', count: 1 }])
})
