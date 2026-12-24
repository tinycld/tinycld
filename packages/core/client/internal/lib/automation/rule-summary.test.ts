import {
    needsPackage,
    ruleSummary,
    runsAsText,
    runsForClosed,
} from '@tinycld/core/client/internal/lib/automation/rule-summary'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { expect, test } from 'vitest'

const action = (ref: string, label: string) => ({
    ref,
    pkg: 'gadgets',
    label,
    kind: 'native' as const,
    params: [],
    available: true,
})
const catalog: CatalogResponse = {
    triggers: [
        {
            ref: 'gadgets:created',
            pkg: 'gadgets',
            label: 'A gadget is created',
            collection: 'gadgets/gadgets',
            fields: [],
        },
    ],
    actions: [action('gadgets:move', 'Move to shelf'), action('core:apply-label', 'Apply label')],
}
const group = { match: 'all', conditions: [{ field: 'name', op: 'contains', value: 'x' }] }
const ruleWith = (groups: object[], refs: string[], trigger = 'gadgets:created') => ({
    trigger_ref: trigger,
    conditions: { match: 'all', groups },
    actions: refs.map(ref => ({ uid: ref, ref, params: {} })),
})

test.each([
    [
        [group, group],
        ['gadgets:move', 'core:apply-label'],
        'A gadget is created · 2 conditions · Move to shelf, Apply label',
    ],
    [[group], ['gadgets:move'], 'A gadget is created · 1 condition · Move to shelf'],
    [[], ['gadgets:move'], 'A gadget is created · Move to shelf'],
])('%j and %j', (groups, refs, text) => {
    expect(ruleSummary(ruleWith(groups, refs), catalog)).toBe(text)
})

test('a part that is not in the catalog shows its ref', () => {
    expect(ruleSummary(ruleWith([], ['gone:y'], 'gone:x'), catalog)).toBe('gone:x · gone:y')
    expect(ruleSummary({ trigger_ref: 'gone:x', conditions: null, actions: null }, catalog)).toBe(
        'gone:x'
    )
})

test('whose rights a rule uses', () => {
    const org = { scope: 'org' } as const
    const ann = { name: 'Ann Lee', deleted: false, disabled: false }
    expect(runsAsText(org, ann)).toBe('Runs as Ann Lee')
    expect(runsAsText(org, { ...ann, disabled: true })).toBe('Runs as Ann Lee (disabled)')
    expect(runsAsText(org, { ...ann, deleted: true, disabled: true })).toBe(
        'Runs as Ann Lee (deleted)'
    )
    for (const role of ['owner', 'admin']) {
        expect(runsAsText(org, { ...ann, role })).toBe('Runs as Ann Lee')
    }
    for (const role of ['member', 'guest']) {
        expect(runsAsText(org, { ...ann, role })).toBe('Runs as Ann Lee (no longer an admin)')
    }
    expect(runsAsText(org, { ...ann, role: 'member', disabled: true })).toBe(
        'Runs as Ann Lee (disabled)'
    )
    // The role of a deleted person is empty
    expect(runsAsText(org, { ...ann, role: '', deleted: true })).toBe('Runs as Ann Lee (deleted)')
    // A member may not read the role of another person, or who is disabled
    expect(runsAsText(org, { name: 'Ann Lee', deleted: false })).toBe('Runs as Ann Lee')
    expect(runsAsText(org, { ...ann, name: null })).toBe('Runs as a person with no name')
    expect(runsAsText(org, undefined)).toBeNull()
    expect(runsAsText({ scope: 'personal' }, ann)).toBeNull()
})

test('the package that is missing, of the trigger or of an action', () => {
    expect(needsPackage(ruleWith([], ['gadgets:move']), catalog)).toBeNull()
    expect(needsPackage(ruleWith([], ['gadgets:move'], 'gone:x'), catalog)).toBe('gone')
    expect(needsPackage(ruleWith([], ['parts:mend']), catalog)).toBe('parts')
    expect(needsPackage(ruleWith([], [], 'no ref'), catalog)).toBeNull()
})

test('a rule that still runs for a closed package, by its trigger or an action', () => {
    const closed = new Set(['gadgets'])
    const runs = (refs: string[], trigger?: string, enabled = true) =>
        runsForClosed({ ...ruleWith([], refs, trigger), enabled }, catalog, closed)
    expect(runs(['core:apply-label'])).toBe(true)
    expect(runs(['gadgets:move'], 'core:apply-label')).toBe(true)
    expect(runs(['core:apply-label'], 'core:apply-label')).toBe(false)
    expect(runs(['gadgets:move'], undefined, false)).toBe(false)
    // The server does not have `parts`, so the rule does not do all its work
    expect(runs(['parts:mend'])).toBe(false)
})
