import {
    needsPackage,
    ruleSummary,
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

test('the package that is missing, of the trigger or of an action', () => {
    expect(needsPackage(ruleWith([], ['gadgets:move']), catalog)).toBeNull()
    expect(needsPackage(ruleWith([], ['gadgets:move'], 'gone:x'), catalog)).toBe('gone')
    expect(needsPackage(ruleWith([], ['parts:mend']), catalog)).toBe('parts')
    expect(needsPackage(ruleWith([], [], 'no ref'), catalog)).toBeNull()
})
