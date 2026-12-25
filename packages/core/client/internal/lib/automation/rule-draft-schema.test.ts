import type { DraftCondition } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import { emptyDraft, type RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import { ruleDraftSchemaFor } from '@tinycld/core/client/internal/lib/automation/rule-draft-schema'
import { FORM_SUBMITTED_TRIGGER } from '@tinycld/core/client/lib/automation/form-trigger'
import {
    type CatalogAction,
    type CatalogField,
    type CatalogParam,
    type CatalogResponse,
    type RuleActionItem,
    SECRET_MAX,
    TRIGGER_ORG_ONLY,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { describe, expect, test } from 'vitest'

type Type = CatalogField['type']

const field = (key: string, type: Type, options?: string[]): CatalogField => ({
    key,
    label: key.toUpperCase(),
    type,
    ...(options && { options }),
})
const param = (key: string, type: Type, given: Partial<CatalogParam> = {}): CatalogParam => ({
    key,
    label: key.toUpperCase(),
    field: field(key, type, type === 'select' ? ['new', 'done'] : undefined),
    template: true,
    required: false,
    ...given,
})
const action = (ref: string, params: CatalogParam[], given: Partial<CatalogAction> = {}) => ({
    ref,
    pkg: 'gadgets',
    label: ref,
    kind: 'native' as const,
    params,
    available: true,
    ...given,
})

const catalog: CatalogResponse = {
    triggers: [
        {
            ref: 'core:manual',
            pkg: 'core',
            label: 'Run manually',
            synthetic: 'manual',
            fields: [],
        },
        {
            ref: 'core:schedule',
            pkg: 'core',
            label: 'On a schedule',
            synthetic: 'schedule',
            fields: [],
        },
        {
            ref: FORM_SUBMITTED_TRIGGER,
            pkg: 'core',
            label: 'A web form is sent',
            collection: 'core/form_submissions',
            fields: [],
        },
        {
            ref: 'gadgets:created',
            pkg: 'gadgets',
            label: 'A gadget is created',
            collection: 'gadgets/gadgets',
            fields: [
                field('subject', 'text'),
                field('is_new', 'boolean'),
                field('size', 'number'),
                field('due', 'date'),
                field('status', 'select', ['new', 'done']),
                field('shelf', 'relation'),
            ],
        },
        {
            ref: 'gadgets:joined',
            pkg: 'gadgets',
            label: 'Somebody joins',
            collection: 'gadgets/people',
            orgOnly: true,
            fields: [],
        },
    ],
    actions: [
        action('core:notify', [param('title', 'text', { required: true }), param('url', 'text')]),
        action('core:post-webhook', [param('url', 'text', { required: true })]),
        action('core:send-email', [param('to', 'text', { required: true })]),
        action('gadgets:ping', []),
        action('gadgets:sign', [param('key', 'text', { secret: true })]),
        action('gadgets:gone', [param('title', 'text', { required: true })], { available: false }),
        action('gadgets:set', [
            param('size', 'number'),
            param('due', 'date'),
            param('is_new', 'boolean'),
            param('status', 'select'),
        ]),
        action('gadgets:move', [param('shelf', 'relation')], {
            kind: 'record-op',
            collection: 'gadgets/gadgets',
            opTarget: 'trigger-record',
        }),
        action('gadgets:mend', [], {
            kind: 'record-op',
            collection: 'gadgets/parts',
            opTarget: 'trigger-record',
        }),
    ],
}

const doing = (ref: string, params: RuleActionItem['params'] = {}): RuleActionItem => ({
    uid: ref,
    ref,
    params,
})
const draftWith = (given: Partial<RuleDraft> = {}): RuleDraft => ({
    ...emptyDraft('personal'),
    name: 'Sorter',
    trigger: 'gadgets:created',
    actions: [doing('gadgets:ping')],
    ...given,
})
const conditionsWith = (...conditions: Omit<DraftCondition, 'uid'>[]): RuleDraft['conditions'] => ({
    match: 'all',
    groups: [
        {
            uid: 'g',
            match: 'all',
            conditions: conditions.map((item, index) => ({ uid: `c${index}`, ...item })),
        },
    ],
})

/** Each issue as `path: message`. */
function issuesOf(draft: RuleDraft, stored?: RuleDraft): string[] {
    const { error } = ruleDraftSchemaFor(catalog, stored).safeParse(draft)
    return (error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const conditionIssues = (...conditions: Omit<DraftCondition, 'uid'>[]) =>
    issuesOf(draftWith({ conditions: conditionsWith(...conditions) })).map(issue =>
        issue.replace('conditions.groups.0.conditions.', '')
    )
const actionIssues = (...actions: RuleActionItem[]) => issuesOf(draftWith({ actions }))

test('an empty draft names each part that is missing', () => {
    expect(issuesOf(emptyDraft('personal'))).toEqual([
        'name: Name is required',
        'trigger: Trigger is required',
        'actions: At least one action is required',
    ])
    expect(issuesOf(draftWith({ name: '   ' }))).toEqual(['name: Name is required'])
})

test('a good draft passes with no conditions, and its name loses the spaces around it', () => {
    const result = ruleDraftSchemaFor(catalog).safeParse(draftWith({ name: '  Sorter ' }))
    expect(result.data).toEqual(draftWith())
})

describe('the trigger', () => {
    test('must be there', () => {
        expect(issuesOf(draftWith({ trigger: 'gone:x' }))).toEqual([
            'trigger: This trigger is not available.',
        ])
    })

    test.each([undefined, '', 'every day', '61 * * * *'])('refuses the schedule %j', cron => {
        const draft = draftWith({ trigger: 'core:schedule', triggerConfig: { cron } })
        expect(issuesOf(draft)).toEqual(['triggerConfig.cron: Enter a valid schedule'])
    })

    test('takes a schedule, also with spaces around it', () => {
        const draft = draftWith({
            trigger: 'core:schedule',
            triggerConfig: { cron: ' 0 8 * * 1 ' },
        })
        expect(issuesOf(draft)).toEqual([])
    })

    test('of records that nobody owns is only for a rule of the organization', () => {
        const personal = draftWith({ trigger: 'gadgets:joined' })
        expect(issuesOf(personal)).toEqual([`trigger: ${TRIGGER_ORG_ONLY}`])
        expect(issuesOf({ ...personal, scope: 'org' })).toEqual([])
        // A stored one can still get another name, as on the server
        expect(issuesOf({ ...personal, name: 'Other' }, personal)).toEqual([])
    })

    test('a web form trigger needs its form', () => {
        const draft = draftWith({ trigger: FORM_SUBMITTED_TRIGGER })
        expect(issuesOf(draft)).toEqual(['triggerConfig.form: Choose a web form.'])
        expect(issuesOf({ ...draft, triggerConfig: { form: 'f1' } })).toEqual([])
    })
})

describe('a condition', () => {
    test('has its issue on the part that is wrong', () => {
        expect(
            conditionIssues(
                { field: '', op: '' },
                { field: 'nope', op: 'contains', value: 'x' },
                { field: 'is_new', op: 'contains', value: 'x' },
                { field: 'size', op: 'gt' }
            )
        ).toEqual([
            '0.field: Choose a field.',
            '1.field: The trigger has no field “nope”.',
            '2.op: IS_NEW: choose a test.',
            '3.value: SIZE: enter a number.',
        ])
    })

    test.each([
        ['size', 'gt', ''],
        ['size', 'eq', '-'],
        ['size', 'lt', Number.NaN],
        ['size', 'neq', '1,5'],
        ['due', 'within_last_days', ''],
        ['due', 'before', 'tomorrow'],
        ['due', 'after', '2026-02-31'],
        ['subject', 'contains', ''],
        ['subject', 'starts_with', undefined],
        ['status', 'is', undefined],
        ['shelf', 'is_not', ''],
    ])('%s %s refuses %j', (name, op, value) => {
        expect(conditionIssues({ field: name, op, value })).toEqual([
            expect.stringMatching(/^0\.value: [A-Z]+: (enter|choose) a /),
        ])
    })

    test.each([
        ['size', 'gt', 0],
        ['size', 'eq', -2.5],
        ['size', 'eq', '42'],
        ['due', 'within_last_days', 7],
        ['due', 'before', '2026-02-28'],
        ['subject', 'equals', undefined],
        ['shelf', 'is_empty', undefined],
        ['is_new', 'is_true', undefined],
    ])('%s %s takes %j', (name, op, value) => {
        expect(conditionIssues({ field: name, op, value })).toEqual([])
    })

    test('has the limits of the server', () => {
        const long = { field: 'subject', op: 'contains', value: 'x'.repeat(201) }
        expect(conditionIssues(long)).toEqual(['0.value: Use 200 characters or fewer.'])
        const one = { field: 'subject', op: 'contains', value: 'x' }
        expect(conditionIssues(...Array(101).fill(one))).toEqual([
            'conditions: Use 100 conditions or fewer.',
        ])
        const [group] = conditionsWith(one).groups
        const groups = Array.from({ length: 21 }, () => group).filter(item => item !== undefined)
        expect(issuesOf(draftWith({ conditions: { match: 'any', groups } }))).toEqual([
            'conditions: Use 20 groups or fewer.',
        ])
    })

    test('is not for a trigger with no record', () => {
        const conditions = conditionsWith({ field: 'subject', op: 'contains', value: 'x' })
        expect(issuesOf(draftWith({ trigger: 'core:manual', conditions }))).toEqual([
            'conditions: This trigger can have no conditions.',
        ])
    })
})

describe('an action', () => {
    test('must be there, be available and work with the trigger, and its params come after it', () => {
        const wrong = ['gone:x', 'gadgets:gone', 'gadgets:mend'].map(ref => doing(ref))
        expect(actionIssues(...wrong)).toEqual([
            'actions.0: This action is not available. Remove it.',
            'actions.1: The action “gadgets:gone” is not available.',
            'actions.1.params.title: TITLE is required',
            'actions.2: The action “gadgets:mend” does not work with this trigger.',
        ])
        const actions = [doing('gadgets:move', { shelf: 's1' })]
        expect(issuesOf(draftWith({ actions }))).toEqual([])
        expect(issuesOf(draftWith({ actions, trigger: 'core:manual' }))).toHaveLength(1)
    })

    const blanks: RuleActionItem['params'][] = [{}, { title: '' }, { title: '  ' }]
    test.each(blanks)('needs its required param: %j', params => {
        expect(actionIssues(doing('core:notify', params))).toEqual([
            'actions.0.params.title: TITLE is required',
        ])
    })

    test('needs a record for each param that points to one', () => {
        expect(actionIssues(doing('gadgets:move'))).toEqual([
            'actions.0.params.shelf: SHELF is required',
        ])
    })

    test('checks the type of a value, but not of a placeholder', () => {
        const wrong = { size: 'big', due: 'soon', is_new: 'maybe', status: 'lost' }
        expect(actionIssues(doing('gadgets:set', wrong))).toEqual([
            'actions.0.params.size: SIZE: enter a number.',
            'actions.0.params.due: DUE: enter a date as YYYY-MM-DD.',
            'actions.0.params.is_new: IS_NEW: choose yes or no.',
            'actions.0.params.status: STATUS: choose a value.',
        ])
        const goods: RuleActionItem['params'][] = [
            { size: '2.5', due: '2026-01-02', is_new: false, status: 'done' },
            { size: '{{size}}', due: '{{due}}', is_new: '{{is_new}}', status: '{{status}}' },
            { size: '', status: '' },
        ]
        for (const good of goods) {
            expect(actionIssues(doing('gadgets:set', good))).toEqual([])
        }
    })

    test('has a secret that the server takes', () => {
        const secretOf = (length: number) => doing('gadgets:sign', { key: 'x'.repeat(length) })
        expect(actionIssues(secretOf(SECRET_MAX))).toEqual([])
        expect(actionIssues(secretOf(SECRET_MAX + 1))).toEqual([
            'actions.0.params.key: KEY: use 4096 characters or fewer.',
        ])
    })

    test('of core sends only to an address', () => {
        const textFor = (ref: string, params: RuleActionItem['params']) =>
            actionIssues(doing(ref, params)).join()
        expect(textFor('core:send-email', { to: 'ada' })).toMatch(/to: Enter one email address/)
        expect(textFor('core:send-email', { to: 'ada@example.test' })).toBe('')
        expect(textFor('core:send-email', { to: '{{subject}}' })).toBe('')
        expect(textFor('core:post-webhook', { url: 'example.test' })).toMatch(/url: Enter a web/)
        expect(textFor('core:post-webhook', { url: 'https://example.test/{{size}}' })).toBe('')
        expect(textFor('core:post-webhook', { url: 'https://{{subject}}/' })).toMatch(/after the/)
        const link = (url: string) => textFor('core:notify', { title: 'x', url })
        expect(link('https://example.test')).toMatch(/url: Enter a page of this app/)
        expect(link('/a/settings')).toBe('')
        expect(link('')).toBe('')
    })
})

test('the rule has the limits of its size that the server has', () => {
    const actions = Array.from({ length: 101 }, (_, index) => ({
        ...doing('gadgets:ping'),
        uid: `${index}`,
    }))
    const tooMany = draftWith({ actions })
    expect(issuesOf(tooMany)).toEqual([
        expect.stringMatching(/^actions: This rule has 101 actions\. A rule has at most 100\./),
    ])
    expect(issuesOf(draftWith({ actions: actions.slice(1) }))).toEqual([])
    expect(actionIssues(doing('core:notify', { title: 'x'.repeat(70_000) }))).toEqual([
        expect.stringMatching(/^actions: This rule has 70,\d{3} characters .* at most 65,536\./),
    ])
    expect(issuesOf(tooMany, tooMany)).toEqual([])
})

describe('a stored rule', () => {
    const stored = draftWith({
        trigger: 'gone:x',
        conditions: conditionsWith({ field: 'nope', op: 'contains', value: 'x' }),
        actions: [doing('gone:y')],
    })

    test('of a package that is gone can get another name', () => {
        expect(issuesOf({ ...stored, name: 'Other' }, stored)).toEqual([])
    })

    test('is checked in the parts that change', () => {
        const actions = [doing('gone:y', { a: 1 }), doing('core:notify')]
        expect(issuesOf({ ...stored, actions }, stored)).toEqual([
            'actions.0: This action is not available. Remove it.',
            'actions.1.params.title: TITLE is required',
        ])
        const conditions = conditionsWith({ field: 'nope', op: 'contains', value: 'y' })
        const known = { ...stored, trigger: 'gadgets:created' }
        expect(issuesOf({ ...known, conditions }, known)).toHaveLength(1)
        expect(issuesOf(known, known)).toEqual([])
    })
})
