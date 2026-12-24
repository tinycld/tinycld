import { movedWork, rulesNotMoved } from '@tinycld/core/client/internal/lib/members/handover'
import { expect, test } from 'vitest'

const INSTALLED = [
    { name: 'core', nav: null },
    { name: 'widgets', nav: { label: 'Widgets' } },
    { name: 'gadgets', nav: { label: 'A gadget' } },
    { name: 'plain', nav: null },
]

test('the marked fields and the counts of the hook of a package are one number', () => {
    const answer = {
        reassigned: { 'widgets/parts.owner': 3, 'widgets/boxes.keeper': 2, 'plain/rows.owner': 1 },
        packages: {
            widgets: { keysMoved: 4, keysNotMoved: 8, draftsClosed: 16 },
            gadgets: { toolsMoved: 1 },
        },
    }
    expect(movedWork(answer, INSTALLED)).toEqual([
        { name: 'gadgets', label: 'A gadget', count: 1 },
        { name: 'plain', label: 'plain', count: 1 },
        { name: 'widgets', label: 'Widgets', count: 9 },
    ])
})

test('a package that gives nothing to the new owner is not in the list', () => {
    const answer = {
        reassigned: {},
        packages: {
            core: { personalRulesOff: 2, orgRulesMoved: 0, orgRulesNotMoved: 5 },
            widgets: { keysMoved: 0 },
        },
    }
    expect(movedWork(answer, INSTALLED)).toEqual([])
    expect(rulesNotMoved(answer)).toBe(5)
    expect(rulesNotMoved({ reassigned: {}, packages: {} })).toBe(0)
})

test('the rules of the organization have a name of their own', () => {
    const answer = { reassigned: {}, packages: { core: { orgRulesMoved: 2 } } }
    expect(movedWork(answer, INSTALLED)).toEqual([
        { name: 'core', label: 'Rules of the organization', count: 2 },
    ])
})
