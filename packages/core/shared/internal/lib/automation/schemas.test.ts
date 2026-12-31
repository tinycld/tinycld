import {
    conditionsAstSchema,
    ruleActionsSchema,
    validateDefinitions,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'
import { describe, expect, it } from 'vitest'

const validAst = {
    match: 'all',
    groups: [
        {
            match: 'any',
            conditions: [
                { field: 'sender_email', op: 'contains', value: '@acme.com' },
                { field: 'sender_email', op: 'contains', value: '@example.com' },
            ],
        },
        { match: 'all', conditions: [{ field: 'has_attachments', op: 'is_true' }] },
    ],
}

describe('conditionsAstSchema', () => {
    it('accepts the spec example AST', () => {
        expect(conditionsAstSchema.safeParse(validAst).success).toBe(true)
    })

    it('accepts an empty groups array (rule with no conditions)', () => {
        expect(conditionsAstSchema.safeParse({ match: 'all', groups: [] }).success).toBe(true)
    })

    it('rejects an unknown operator', () => {
        const bad = {
            match: 'all',
            groups: [{ match: 'any', conditions: [{ field: 'x', op: 'regex', value: 'y' }] }],
        }
        expect(conditionsAstSchema.safeParse(bad).success).toBe(false)
    })

    it('rejects a value-carrying op with no value', () => {
        const bad = {
            match: 'all',
            groups: [{ match: 'any', conditions: [{ field: 'x', op: 'contains' }] }],
        }
        expect(conditionsAstSchema.safeParse(bad).success).toBe(false)
    })

    it('accepts a value-less op with no value', () => {
        const ok = {
            match: 'all',
            groups: [{ match: 'any', conditions: [{ field: 'x', op: 'is_empty' }] }],
        }
        expect(conditionsAstSchema.safeParse(ok).success).toBe(true)
    })

    it('rejects a value-less op that carries a stray value', () => {
        const bad = {
            match: 'all',
            groups: [{ match: 'any', conditions: [{ field: 'x', op: 'is_empty', value: 'junk' }] }],
        }
        expect(conditionsAstSchema.safeParse(bad).success).toBe(false)
    })

    it('rejects a group with zero conditions', () => {
        const bad = { match: 'all', groups: [{ match: 'any', conditions: [] }] }
        expect(conditionsAstSchema.safeParse(bad).success).toBe(false)
    })

    const ast = (groups: number, conditions: number, length: number) => {
        const condition = { field: 'x', op: 'contains', value: 'v'.repeat(length) }
        const group = { match: 'any', conditions: Array(conditions).fill(condition) }
        return { match: 'any', groups: Array(groups).fill(group) }
    }

    it('accepts the largest conditions', () => {
        for (const largest of [ast(20, 5, 200), ast(1, 100, 200)]) {
            expect(conditionsAstSchema.safeParse(largest).success).toBe(true)
        }
    })

    it.each([
        ['groups', ast(21, 1, 1), 'groups', 'Use 20 groups or fewer.'],
        ['conditions in a group', ast(1, 101, 1), 'groups', 'Use 100 conditions or fewer.'],
        ['conditions in all groups', ast(17, 6, 1), 'groups', 'Use 100 conditions or fewer.'],
        [
            'characters',
            ast(1, 1, 201),
            'groups.0.conditions.0.value',
            'Use 200 characters or fewer.',
        ],
    ])('rejects too many %s', (_name, bad, path, message) => {
        const [issue] = conditionsAstSchema.safeParse(bad).error?.issues ?? []
        expect(issue).toMatchObject({ code: 'too_big', message })
        expect(issue?.path.join('.')).toBe(path)
    })
})

describe('ruleActionsSchema', () => {
    it('accepts an ordered action list with qualified refs', () => {
        const ok = [
            { uid: 'a', ref: 'gizmos:move-to-folder', params: { folder: 'abc123def456ghi' } },
            { uid: 'b', ref: 'core:apply-label', params: { label: 'abc123def456ghi' } },
        ]
        expect(ruleActionsSchema.parse(ok)).toEqual(ok)
    })

    it('rejects an unqualified ref and an empty list', () => {
        const unqualified = [{ uid: 'a', ref: 'move-to-folder', params: {} }]
        expect(ruleActionsSchema.safeParse(unqualified).success).toBe(false)
        expect(ruleActionsSchema.safeParse([]).success).toBe(false)
    })

    it('rejects an action with no uid', () => {
        for (const uid of [undefined, '']) {
            const action = { uid, ref: 'core:notify', params: {} }
            expect(ruleActionsSchema.safeParse([action]).success).toBe(false)
        }
    })

    it('takes params that are texts, numbers and booleans, and names each other one', () => {
        const withParams = (params: unknown) =>
            ruleActionsSchema.safeParse([{ uid: 'a', ref: 'core:notify', params }])
        const good = { text: 'x', empty: '', count: 1, isOn: false }
        expect(withParams(good).data).toEqual([{ uid: 'a', ref: 'core:notify', params: good }])

        for (const other of [null, ['x'], { y: 1 }, Number.NaN, Number.POSITIVE_INFINITY]) {
            const [issue, ...more] = withParams({ ...good, other }).error?.issues ?? []
            expect(issue?.path).toEqual([0, 'params', 'other'])
            expect(more).toEqual([])
        }
        for (const params of [null, [], 'x', 1]) {
            expect(withParams(params).error?.issues[0]?.path).toEqual([0, 'params'])
        }
    })

    it('defaults params to an empty object', () => {
        const parsed = ruleActionsSchema.parse([{ uid: 'a', ref: 'core:notify' }])
        expect(parsed[0].params).toEqual({})
    })
})

describe('validateDefinitions', () => {
    const good: AutomationDefinitions = {
        triggers: [
            {
                id: 'message-received',
                label: 'A message arrives',
                collection: 'mail_messages',
                on: 'create',
            },
        ],
        actions: [
            {
                id: 'move-to-folder',
                label: 'Move to folder',
                kind: 'record-op',
                collection: 'mail_messages',
                op: {
                    type: 'update',
                    target: 'trigger-record',
                    set: { alias: { param: 'alias' } },
                },
                params: [{ key: 'alias', field: 'alias' }],
            },
        ],
    }

    it('returns no errors for a valid definition set', () => {
        expect(validateDefinitions('gizmos', good)).toEqual([])
    })

    it('rejects malformed and duplicate ids', () => {
        const dup: AutomationDefinitions = {
            triggers: [
                { id: 'Same_Id', label: 'x', collection: 'c', on: 'create' },
                { id: 'Same_Id', label: 'y', collection: 'c', on: 'create' },
            ],
        }
        const errors = validateDefinitions('gizmos', dup)
        expect(errors.some(e => e.includes('kebab-case'))).toBe(true)
        expect(errors.some(e => e.includes('duplicate'))).toBe(true)
    })

    it('rejects synthetic triggers outside core', () => {
        const synthetic: AutomationDefinitions = {
            triggers: [{ id: 'schedule', label: 'On a schedule', synthetic: 'schedule' }],
        }
        expect(validateDefinitions('gizmos', synthetic).some(e => e.includes('synthetic'))).toBe(
            true
        )
        expect(validateDefinitions('core', synthetic, { allowSynthetic: true })).toEqual([])
    })

    it('rejects an extra field whose key is not snake_case', () => {
        const bad: AutomationDefinitions = {
            triggers: [
                {
                    id: 'thing-created',
                    label: 'A thing is created',
                    collection: 'c',
                    on: 'create',
                    extraFields: [{ key: 'Bad-Key', label: 'Bad', type: 'boolean' }],
                },
            ],
        }
        expect(
            validateDefinitions('gizmos', bad).some(e => e.includes("extra field 'Bad-Key'"))
        ).toBe(true)
    })

    it('rejects a watch clause on a non-update trigger', () => {
        const bad: AutomationDefinitions = {
            triggers: [
                {
                    id: 'thing-created',
                    label: 'A thing is created',
                    collection: 'things',
                    on: 'create',
                    watch: ['status'],
                },
            ],
        }
        expect(validateDefinitions('gizmos', bad).some(e => e.includes('declares watch'))).toBe(
            true
        )
    })

    it('rejects an empty fields list on a trigger', () => {
        const bad: AutomationDefinitions = {
            triggers: [
                {
                    id: 'message-received',
                    label: 'A message arrives',
                    collection: 'mail_messages',
                    on: 'create',
                    fields: [],
                },
            ],
        }
        expect(validateDefinitions('gizmos', bad).some(e => e.includes('empty fields list'))).toBe(
            true
        )
    })

    it('rejects a record-op whose set references an undeclared param', () => {
        const bad: AutomationDefinitions = {
            actions: [
                {
                    id: 'move',
                    label: 'Move',
                    kind: 'record-op',
                    collection: 'c',
                    op: {
                        type: 'update',
                        target: 'trigger-record',
                        set: { folder: { param: 'missing' } },
                    },
                    params: [],
                },
            ],
        }
        expect(validateDefinitions('gizmos', bad).some(e => e.includes('missing'))).toBe(true)
    })

    // A typed relation param with no target reaches the UI as a picker over
    // nothing — the failure that stayed silent until runtime before this rule.
    it('rejects a typed relation param without a relationTarget', () => {
        const bad: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-assignee',
                    label: 'Add an assignee',
                    kind: 'native',
                    params: [{ key: 'user', type: 'relation' }],
                },
            ],
        }
        expect(validateDefinitions('gadgets', bad).some(e => e.includes('no relationTarget'))).toBe(
            true
        )
    })

    it('rejects a relationTarget on a non-relation typed param', () => {
        const bad: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-assignee',
                    label: 'Add an assignee',
                    kind: 'native',
                    params: [{ key: 'note', type: 'text', relationTarget: 'users' }],
                },
            ],
        }
        expect(
            validateDefinitions('gadgets', bad).some(e => e.includes('declares relationTarget'))
        ).toBe(true)
    })

    it('accepts a typed relation param that names its target', () => {
        const good: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-assignee',
                    label: 'Add an assignee',
                    kind: 'native',
                    params: [{ key: 'user', type: 'relation', relationTarget: 'users' }],
                },
            ],
        }
        expect(validateDefinitions('gadgets', good)).toEqual([])
    })

    it('rejects a relationMatch on a non-relation typed param', () => {
        const bad: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-row',
                    label: 'Add a row',
                    kind: 'native',
                    params: [{ key: 'note', type: 'text', relationMatch: { status: 'open' } }],
                },
            ],
        }
        expect(validateDefinitions('gadgets', bad).some(e => e.includes('relationMatch'))).toBe(
            true
        )
    })

    it('rejects a relationCreate without a nameField', () => {
        const bad: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-row',
                    label: 'Add a row',
                    kind: 'native',
                    params: [
                        {
                            key: 'ticket',
                            type: 'relation',
                            relationTarget: 'tickets',
                            relationCreate: { label: 'New ticket', nameField: '' },
                        },
                    ],
                },
            ],
        }
        expect(validateDefinitions('gadgets', bad).some(e => e.includes('nameField'))).toBe(true)
    })

    it('accepts a relation param that matches and creates', () => {
        const good: AutomationDefinitions = {
            actions: [
                {
                    id: 'add-row',
                    label: 'Add a row',
                    kind: 'native',
                    params: [
                        {
                            key: 'ticket',
                            type: 'relation',
                            relationTarget: 'tickets',
                            relationMatch: { status: 'open', urgent: false },
                            relationCreate: {
                                label: 'New ticket',
                                nameField: 'title',
                                ownerField: 'user',
                                values: { status: 'open' },
                            },
                        },
                    ],
                },
            ],
        }
        expect(validateDefinitions('gadgets', good)).toEqual([])
    })

    // Column params inherit the column's target; declaring one is not the
    // authoring mistake the typed-param rule guards against.
    it('leaves column-referencing params out of the relation checks', () => {
        const good: AutomationDefinitions = {
            actions: [
                {
                    id: 'move',
                    label: 'Move',
                    kind: 'record-op',
                    collection: 'c',
                    op: {
                        type: 'update',
                        target: 'trigger-record',
                        set: { folder: { param: 'folder' } },
                    },
                    params: [{ key: 'folder', field: 'folder' }],
                },
            ],
        }
        expect(validateDefinitions('gizmos', good)).toEqual([])
    })
})
