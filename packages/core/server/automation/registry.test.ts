import type {
    ActionContext,
    AutomationParts,
    SchemaShape,
    TriggerParts,
} from '@tinycld/core/server/automation/registry'
import type {
    ActionDef,
    AutomationDefinitions,
    FieldType,
    ParamDef,
    RecordTriggerDefBase,
    TypedParamDef,
} from '@tinycld/core/shared/lib/automation/types'
import { beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest'

const schema: SchemaShape = {
    'stub/boards': { fields: { title: { type: 'text' }, closed: { type: 'boolean' } } },
    'stub/cards': {
        fields: {
            subject: { type: 'text' },
            has_attachments: { type: 'boolean' },
            points: { type: 'number' },
            due: { type: 'date' },
            status: { type: 'select', options: ['new', 'done'] },
            board: { type: 'relation', target: 'stub/boards' },
            owner: { type: 'relation', target: 'users' },
            pin: { type: 'text', hasReadRule: true },
            tags: { type: 'json' },
            scan: { type: 'file' },
        },
    },
    users: { fields: { name: { type: 'text' } } },
}

function fakeServer() {
    const hooks = { beforeCommit: vi.fn(), after: vi.fn() }
    const rpc = { define: vi.fn() }
    return { hooks, rpc, server: { hooks, rpc } as unknown as AutomationParts['server'] }
}
const parts: AutomationParts = { server: fakeServer().server, schema }

type CardTrigger = RecordTriggerDefBase<string, string>
const cardAdded = (values: Partial<CardTrigger> = {}): CardTrigger => ({
    id: 'card-added',
    label: 'A card is added',
    collection: 'stub/cards',
    on: 'create',
    ...values,
})
const triggers = (...values: Partial<CardTrigger>[]): AutomationDefinitions => ({
    triggers: values.map(cardAdded),
})
const known = { key: 'known', label: 'Author is known', type: 'boolean' } as const

const send: ActionDef = {
    id: 'send',
    label: 'Send a card',
    kind: 'native',
    params: [
        { key: 'to', type: 'text', recipient: true },
        { key: 'copy_to', type: 'text', recipient: true, label: 'Copy' },
        { key: 'subject', type: 'text', required: true },
        { key: 'token', type: 'text', secret: true },
        { key: 'size', type: 'select', options: ['small', 'large'] },
    ],
}
const move: ActionDef = {
    id: 'move',
    label: 'Move a card',
    kind: 'record-op',
    collection: 'stub/cards',
    op: { type: 'update', target: 'trigger-record', set: { board: { param: 'board' } } },
    params: [{ key: 'board', field: 'board' }],
}
/** A native action with one param that picks a board. */
const file = (param: Partial<TypedParamDef> = {}): AutomationDefinitions => ({
    actions: [
        {
            id: 'file',
            label: 'File a card',
            kind: 'native',
            params: [{ key: 'board', type: 'relation', relationTarget: 'stub/boards', ...param }],
        },
    ],
})
const run = async () => {}
const mayUseRecord = { board: async () => true }
const withFile: AutomationParts = { ...parts, actions: { file: { run, mayUseRecord } } }

// The entries live as long as their module, so each test loads the modules again
async function load() {
    const entries = await import('@tinycld/core/server/internal/automation/entries')
    const { catalog } = await import('@tinycld/core/server/internal/automation/catalog')
    const registry = await import('@tinycld/core/server/automation/registry')
    return { ...entries, ...registry, catalog }
}
let registry: Awaited<ReturnType<typeof load>>
beforeEach(async () => {
    vi.resetModules()
    registry = await load()
})

/** Gives the entries of `stub`. */
const provide = (definitions: AutomationDefinitions, given = parts) =>
    registry.provideAutomation('stub', definitions, given)
/** The fields of the first trigger in the catalog. */
const fieldsOf = (definitions: AutomationDefinitions, given = parts) => {
    provide(definitions, given)
    return registry.catalog().triggers[0]?.fields ?? []
}

describe('an entry that stops the load', () => {
    test('a wrong id and a trigger with no record', () => {
        expect(() => provide(triggers({ id: 'NotKebab' }))).toThrow(
            /stub: trigger id 'NotKebab' must be kebab-case/
        )
        const synthetic: AutomationDefinitions = {
            triggers: [{ id: 'x', label: 'X', synthetic: 'manual' }],
        }
        expect(() => provide(synthetic)).toThrow(/only core/)
    })

    test('a package name that a ref cannot have', () => {
        for (const pkg of ['a:b', 'Stub', '']) {
            expect(() => registry.provideAutomation(pkg, triggers({}), parts), pkg).toThrow(
                `'${pkg}' is no package name`
            )
        }
    })

    test('a record action with a run', () => {
        const given = { ...parts, actions: { move: { run, mayUseRecord } } }
        expect(() => provide({ actions: [move] }, given)).toThrow(
            /action 'move' has a run, and a record action has none/
        )
    })

    test('a trigger with extra fields and no function that gives their values', () => {
        const message = /trigger 'card-added': extraFields has no fields function/
        expect(() => provide(triggers({ extraFields: [known] }))).toThrow(message)
        const given = { ...parts, triggers: { 'card-added': { offersField: () => true } } }
        expect(() => provide(triggers({ extraFields: [known] }), given)).toThrow(message)
    })

    test('a set that writes a param in a field of another kind', () => {
        const given = { ...parts, actions: { move: { mayUseRecord } } }
        const moveWith = (field: string, param: ParamDef): AutomationDefinitions => ({
            actions: [
                {
                    ...move,
                    op: {
                        type: 'update',
                        target: 'trigger-record',
                        set: { [field]: { param: 'p' } },
                    },
                    params: [param],
                },
            ],
        })
        const text: ParamDef = { key: 'p', type: 'text' }
        const board: ParamDef = { key: 'p', type: 'relation', relationTarget: 'stub/boards' }
        const noBoard = "param 'p' is no relation to stub/boards, as the field 'board' is"
        const noRelation = "param 'p' is a relation, and the field 'subject' is none"
        for (const [field, param, message] of [
            ['board', text, noBoard],
            ['board', { key: 'p', field: 'subject' }, noBoard],
            ['board', { key: 'p', field: 'owner' }, noBoard],
            ['owner', board, "param 'p' is no relation to users, as the field 'owner' is"],
            ['subject', board, noRelation],
            ['subject', { key: 'p', field: 'board' }, noRelation],
            // Each reader of the record could then read the secret
            [
                'subject',
                { key: 'p', type: 'text', secret: true },
                "param 'p' is a secret, and the field 'subject' would show it",
            ],
            ['tags', text, "no rule can use the json field 'tags'"],
            ['scan', text, "no rule can use the file field 'scan'"],
        ] as [string, ParamDef, string][]) {
            expect(() => provide(moveWith(field, param), given), message).toThrow(message)
        }
        const mayUse = { ...parts, actions: { move: { mayUseRecord: { p: async () => true } } } }
        expect(() => provide(moveWith('board', board), mayUse)).not.toThrow()
    })

    test('a native action with no run', () => {
        expect(() => provide({ actions: [send] })).toThrow(/stub: action 'send' has no run/)
    })

    // A rule stores one secret for each action
    test('an action with two secret params', () => {
        const params: TypedParamDef[] = [
            { key: 'token', type: 'text', secret: true },
            { key: 'key', type: 'text', secret: true },
        ]
        const action: ActionDef = { id: 'sign', label: 'Sign', kind: 'native', params }
        const given = { ...parts, actions: { sign: { run } } }
        expect(() => provide({ actions: [action] }, given)).toThrow(
            /action 'sign' has more than one secret param/
        )
    })

    // The secret is stored as a text, and a mark takes its place in the rule
    test('a secret param that is no text', () => {
        const given = { ...parts, actions: { sign: { run } } }
        for (const type of ['number', 'select'] as const) {
            const params: TypedParamDef[] = [{ key: 'token', type, secret: true }]
            const action: ActionDef = { id: 'sign', label: 'Sign', kind: 'native', params }
            expect(() => provide({ actions: [action] }, given), type).toThrow(
                /action 'sign' param 'token' is a secret, and its type is no text/
            )
        }
    })

    test('a relation param with no mayUseRecord, of a field and of its own', () => {
        const message = /param 'board' has no mayUseRecord/
        expect(() => provide({ actions: [move] })).toThrow(message)
        expect(() => provide(file(), { ...parts, actions: { file: { run } } })).toThrow(message)
    })

    test('parts of a trigger, an action or a param that is not defined', () => {
        const definitions = { ...triggers({}), actions: [move] }
        const moves = (names: Record<string, () => Promise<boolean>>) => ({
            ...parts,
            actions: { move: { mayUseRecord: { ...mayUseRecord, ...names } } },
        })
        for (const [given, message] of [
            [{ ...moves({}), triggers: { gone: {} } }, /no trigger 'gone'/],
            [{ ...parts, actions: { ...moves({}).actions, gone: {} } }, /no action 'gone'/],
            [moves({ gone: async () => true }), /action 'move' has no relation param 'gone'/],
            [{ ...moves({}), sendGuards: { 'stub/gone': () => null } }, /'stub\/gone'/],
            [{ ...moves({}), files: { 'stub/gone': async () => [] } }, /'stub\/gone'/],
        ] as const) {
            expect(() => provide(definitions, given)).toThrow(message)
        }
    })

    test('owner fields that the schema does not have, or with no function that reads them', () => {
        const given = (trigger: TriggerParts) => ({
            ...parts,
            triggers: { 'card-added': trigger },
        })
        const owners = () => []
        expect(() => provide(triggers({}), given({ owners, ownerFields: ['gone'] }))).toThrow(
            /trigger 'card-added': 'stub\/cards' has no field 'gone'/
        )
        expect(() => provide(triggers({}), given({ ownerFields: ['board'] }))).toThrow(
            /trigger 'card-added': ownerFields has no owners function/
        )
        expect(() =>
            provide(triggers({}), given({ owners, ownerFields: ['board', 'tags'] }))
        ).not.toThrow()
    })

    test('names for the records of an unknown collection, or of another package', () => {
        const given = (address: string) => ({
            ...parts,
            recordLabels: { [address]: () => 'A name' },
        })
        expect(() => provide(triggers({}), given('stub/gone'))).toThrow(
            /recordLabels: the schema has no collection 'stub\/gone'/
        )
        expect(() => provide(triggers({}), given('users'))).toThrow(
            /recordLabels: 'users' is of another package/
        )
        expect(() => provide(triggers({}), given('stub/boards'))).not.toThrow()
    })

    test('a trigger that names what the schema does not have', () => {
        for (const [values, message] of [
            [{ collection: 'stub/gone' }, /the schema has no collection 'stub\/gone'/],
            [{ fields: ['subject', 'gone'] }, /'stub\/cards' has no field 'gone'/],
            [{ fields: [{ key: 'gone', label: 'Gone' }] }, /'stub\/cards' has no field 'gone'/],
            // A property of each object is no field
            [{ fields: ['constructor'] }, /'stub\/cards' has no field 'constructor'/],
            [{ on: 'update', watch: ['gone'] }, /'stub\/cards' has no field 'gone'/],
            [{ ownerField: 'gone' }, /'stub\/cards' has no field 'gone'/],
            [{ ownerField: 'board' }, /'board' is no relation to users/],
        ] as [Partial<CardTrigger>, RegExp][]) {
            expect(() => provide(triggers(values)), String(message)).toThrow(message)
        }
    })

    test('a trigger or a param that names a json or file field', () => {
        for (const field of ['tags', 'scan']) {
            const message = new RegExp(`no rule can use the (json|file) field '${field}'`)
            expect(() => provide(triggers({ fields: ['subject', field] }))).toThrow(message)
            const action = { ...move, params: [{ key: 'board', field }] }
            expect(() => provide({ actions: [action] })).toThrow(message)
        }
    })

    test('a record action that names what the schema does not have', () => {
        const given = { ...parts, actions: { move: { mayUseRecord } } }
        const { collection, op, params } = move
        for (const [action, message] of [
            [{ collection: 'stub/gone', op, params }, /the schema has no collection 'stub\/gone'/],
            [
                { collection, op: { ...op, set: { gone: 1 } }, params },
                /'stub\/cards' has no field 'gone'/,
            ],
            [
                { collection, op, params: [{ key: 'board', field: 'gone' }] },
                /'stub\/cards' has no field 'gone'/,
            ],
        ] as [Pick<typeof move, 'collection' | 'op' | 'params'>, RegExp][]) {
            expect(() => provide({ actions: [{ ...move, ...action }] }, given)).toThrow(message)
        }
    })

    test('a relation whose target the schema does not have', () => {
        const { users: _, ...withoutUsers } = schema
        const given = { ...parts, schema: withoutUsers }
        const message = /the schema has no collection 'users'/
        expect(() => provide(triggers({ fields: ['owner'] }), given)).toThrow(message)
        expect(() => provide(triggers({}), given)).toThrow(message)
        expect(() => provide(triggers({ fields: ['subject'] }), given)).not.toThrow()
    })

    test('a typed relation param that names what its target does not have', () => {
        const create = { label: 'New board', nameField: 'title' }
        for (const [param, message] of [
            [{ relationTarget: 'stub/gone' }, /the schema has no collection 'stub\/gone'/],
            [{ relationMatch: { gone: 1 } }, /'stub\/boards' has no field 'gone'/],
            [{ relationCreate: { ...create, nameField: 'gone' } }, /has no field 'gone'/],
            [{ relationCreate: { ...create, ownerField: 'gone' } }, /has no field 'gone'/],
            [{ relationCreate: { ...create, values: { gone: 1 } } }, /has no field 'gone'/],
        ] as [Partial<TypedParamDef>, RegExp][]) {
            expect(() => provide(file(param), withFile)).toThrow(message)
        }
    })

    test('the error names each problem', () => {
        const definitions = triggers({ fields: ['gone', 'tags'] })
        expect(() => provide(definitions)).toThrow(/'gone'\n.*'tags'/)
    })

    test('a second call of a package', () => {
        provide(triggers({}))
        expect(() => provide(triggers({}))).toThrow(/stub is registered/)
    })

    test('a refused call leaves nothing: no hook and no entry', () => {
        const { hooks, server } = fakeServer()
        expect(() => provide(triggers({ fields: ['gone'] }), { ...parts, server })).toThrow()
        expect(hooks.beforeCommit).not.toHaveBeenCalled()
        expect(registry.catalog()).toEqual({ triggers: [], actions: [] })
    })

    test('a call after the first read of the entries', () => {
        registry.catalog()
        expect(() => provide(triggers({}))).toThrow(/stub: .*while the server code loads/)
    })
})

test('each package with a trigger has a function that tests the conditions of a rule', () => {
    const { rpc, server } = fakeServer()
    const given = { ...parts, server }
    provide(triggers({}, { id: 'card-came' }), given)
    registry.provideAutomation('other', { actions: [] }, given)
    expect(rpc.define.mock.calls.map(([name, , options]) => [name, options])).toEqual([
        ['stub.automationDryRun', { scope: 'read' }],
    ])
})

describe('the hooks', () => {
    test('one for each collection with a trigger, and an after hook for users', () => {
        const { hooks, server } = fakeServer()
        const user = { collection: 'users', fields: ['name'] }
        provide(
            triggers(
                { id: 'added' },
                { id: 'gone', on: 'delete' },
                { id: 'board-added', collection: 'stub/boards' },
                { id: 'user-added', ...user },
                { id: 'user-came', ...user },
                { id: 'user-changed', on: 'update', ...user }
            ),
            { ...parts, server }
        )
        expect(hooks.beforeCommit.mock.calls.map(([collection]) => collection)).toEqual([
            'stub/cards',
            'stub/boards',
        ])
        expect(hooks.after.mock.calls.map(([...args]) => args.slice(0, 2))).toEqual([
            ['users', 'create'],
            ['users', 'update'],
        ])
    })

    test('one for the triggers of two packages on one collection', async () => {
        const [first, second] = [fakeServer(), fakeServer()]
        const start = vi.fn(async () => {})
        registry.provideEngine(start)
        provide(triggers({}), { ...parts, server: first.server })
        const given = { ...parts, server: second.server }
        registry.provideAutomation('other', triggers({ id: 'card-came' }), given)
        expect(second.hooks.beforeCommit).not.toHaveBeenCalled()

        const context = { changes: [], user: null, db: {} }
        await first.hooks.beforeCommit.mock.calls[0]?.[1](context)
        expect(start).toHaveBeenCalledTimes(1)
        expect(start).toHaveBeenCalledWith(
            [
                expect.objectContaining({ ref: 'stub:card-added' }),
                expect.objectContaining({ ref: 'other:card-came' }),
            ],
            context
        )
    })

    test('the engine gets a change of users in the same form', async () => {
        const { hooks, server } = fakeServer()
        const start = vi.fn(async (_triggers: unknown, _context: unknown) => {})
        registry.provideEngine(start)
        const user = { collection: 'users', fields: ['name'] }
        provide(
            triggers(
                { id: 'came', ...user },
                { id: 'changed', on: 'update', ...user },
                { id: 'went', on: 'delete', ...user }
            ),
            { ...parts, server }
        )
        const [record, old] = [
            { id: 'u', name: 'b' },
            { id: 'u', name: 'a' },
        ]
        const runs = hooks.after.mock.calls.map(([, , run]) => run)
        await runs[0]({ record, user: null, db: {} })
        await runs[1]({ record, old, user: null, db: {} })
        await runs[2]({ record, user: null, db: {} })
        expect(start.mock.calls.map(([, context]) => context)).toMatchObject([
            { changes: [{ operation: 'create', id: 'u', record, old: null }] },
            { changes: [{ operation: 'update', id: 'u', record, old }] },
            { changes: [{ operation: 'delete', id: 'u', record: null, old: record }] },
        ])
    })
})

describe('the fields of a trigger in the catalog', () => {
    test('the named fields, in their order, with type, options and target', () => {
        const fields = [
            'subject',
            { key: 'has_attachments', label: 'Files' },
            'due',
            'points',
            'status',
            'board',
        ]
        expect(fieldsOf(triggers({ fields }))).toEqual([
            { key: 'subject', label: 'Subject', type: 'text' },
            { key: 'has_attachments', label: 'Files', type: 'boolean' },
            { key: 'due', label: 'Due', type: 'date' },
            { key: 'points', label: 'Points', type: 'number' },
            { key: 'status', label: 'Status', type: 'select', options: ['new', 'done'] },
            {
                key: 'board',
                label: 'Board',
                type: 'relation',
                relationTarget: 'stub/boards',
                displayField: 'title',
            },
        ])
    })

    test('with no list: each field in the order of the alphabet, with no json, file or protected one', () => {
        const fields = fieldsOf(triggers({}))
        expect(fields.map(({ key }) => key)).toEqual([
            'board',
            'due',
            'has_attachments',
            'owner',
            'points',
            'status',
            'subject',
        ])
        expect(fields).toContainEqual({
            key: 'has_attachments',
            label: 'Has attachments',
            type: 'boolean',
        })
    })

    test('a trigger that names a field with a read rule shows it', () => {
        expect(fieldsOf(triggers({ fields: ['pin'] }))).toEqual([
            { key: 'pin', label: 'Pin', type: 'text' },
        ])
    })

    test('the display field is a text that each reader sees, else the id', () => {
        const boards = (fields: SchemaShape[string]['fields']) => ({
            ...parts,
            schema: { ...schema, 'stub/boards': { fields } },
        })
        const named = triggers({ fields: ['board'] })
        const hidden = { type: 'text', hasReadRule: true } as const
        expect(
            fieldsOf(named, boards({ email: hidden, title: { type: 'json' }, name: hidden }))
        ).toMatchObject([{ displayField: 'id' }])
    })

    test('the extra fields that the server offers come last', () => {
        const extraFields: CardTrigger['extraFields'] = [
            known,
            { key: 'other', label: 'Other', type: 'text' },
        ]
        const definitions = triggers({ fields: ['subject'], extraFields })
        const ofTrigger = { fields: () => [], offersField: (key: string) => key !== 'other' }
        expect(fieldsOf(definitions, { ...parts, triggers: { 'card-added': ofTrigger } })).toEqual([
            { key: 'subject', label: 'Subject', type: 'text' },
            { key: 'fields.known', label: 'Author is known', type: 'boolean' },
        ])
    })

    test('without offersField each extra field is there', () => {
        const definitions = triggers({ fields: ['subject'], extraFields: [known] })
        const given = { ...parts, triggers: { 'card-added': { fields: () => [] } } }
        expect(fieldsOf(definitions, given)).toHaveLength(2)
    })
})

describe('an action in the catalog', () => {
    test('a native action, with the mark of each param', () => {
        provide({ actions: [send] }, { ...parts, actions: { send: { run } } })
        const text = { type: 'text' }
        expect(registry.catalog().actions).toEqual([
            {
                ref: 'stub:send',
                pkg: 'stub',
                label: 'Send a card',
                kind: 'native',
                available: true,
                params: [
                    {
                        key: 'to',
                        label: 'To',
                        field: { key: 'to', label: 'To', ...text },
                        template: true,
                        required: false,
                    },
                    {
                        key: 'copy_to',
                        label: 'Copy',
                        field: { key: 'copy_to', label: 'Copy', ...text },
                        template: true,
                        required: false,
                    },
                    {
                        key: 'subject',
                        label: 'Subject',
                        field: { key: 'subject', label: 'Subject', ...text },
                        template: true,
                        required: true,
                    },
                    {
                        key: 'token',
                        label: 'Token',
                        field: { key: 'token', label: 'Token', ...text },
                        // A key that contains `{{` must stay as it is
                        template: false,
                        required: false,
                        secret: true,
                    },
                    {
                        key: 'size',
                        label: 'Size',
                        field: {
                            key: 'size',
                            label: 'Size',
                            type: 'select',
                            options: ['small', 'large'],
                        },
                        template: false,
                        required: false,
                    },
                ],
            },
        ])
    })

    const board = {
        key: 'board',
        label: 'Board',
        type: 'relation',
        relationTarget: 'stub/boards',
        displayField: 'title',
    }

    test('a record action has the type and the target of the field', () => {
        provide({ actions: [move] }, { ...parts, actions: { move: { mayUseRecord } } })
        expect(registry.catalog().actions).toEqual([
            {
                ref: 'stub:move',
                pkg: 'stub',
                label: 'Move a card',
                kind: 'record-op',
                collection: 'stub/cards',
                opType: 'update',
                opTarget: 'trigger-record',
                available: true,
                params: [
                    { key: 'board', label: 'Board', field: board, template: false, required: true },
                ],
            },
        ])
    })

    test('a typed relation param has its target, and what the picker matches and makes', () => {
        const relationMatch = { closed: false }
        const relationCreate = { label: 'New board', nameField: 'title', values: { closed: false } }
        provide(file({ relationMatch, relationCreate }), withFile)
        expect(registry.catalog().actions[0]?.params[0]?.field).toEqual({
            ...board,
            relationMatch,
            relationCreate,
        })
    })
})

describe('the entries of core', () => {
    const later: AutomationDefinitions = {
        triggers: [
            { id: 'manual', label: 'Run manually', synthetic: 'manual' },
            cardAdded({ fields: ['subject'] }),
        ],
        actions: [send],
    }
    const addCore = () => registry.addEntries('core', later, parts, { waiting: ['card-added'] })
    const refs = () => registry.catalog().triggers.map(({ ref }) => ref)

    test('an action with no run is there, and is not available', () => {
        addCore()
        expect(registry.catalog().actions).toMatchObject([{ ref: 'core:send', available: false }])
    })

    test('a trigger that waits is not in the catalog until its parts are given', () => {
        addCore()
        expect(refs()).toEqual(['core:manual'])
    })

    test('with its parts it is there', () => {
        addCore()
        registry.provideTriggerParts('core:card-added', { files: async () => [] })
        expect(refs()).toEqual(['core:card-added', 'core:manual'])
    })

    test('extra fields need their function when the trigger does not wait any more', () => {
        const definitions = triggers({ fields: ['subject'], extraFields: [known] })
        const message = /'(core:)?card-added'.* extraFields has no fields function/
        expect(() => registry.addEntries('core', definitions, parts, { waiting: [] })).toThrow(
            message
        )
        registry.addEntries('core', definitions, parts, { waiting: ['card-added'] })
        expect(() => registry.provideTriggerParts('core:card-added', {})).toThrow(message)
        registry.provideTriggerParts('core:card-added', { fields: () => [] })
        expect(refs()).toEqual(['core:card-added'])
    })

    test('parts of an unknown trigger, second parts and late parts are errors', () => {
        addCore()
        provide(triggers({}))
        for (const ref of ['core:gone', 'stub:card-added', 'core:send', 'card-added']) {
            expect(() => registry.provideTriggerParts(ref, {}), ref).toThrow(
                `core has no trigger '${ref}'`
            )
        }
        registry.provideTriggerParts('core:card-added', {})
        expect(() => registry.provideTriggerParts('core:card-added', {})).toThrow(
            /'core:card-added' has its parts/
        )
        registry.catalog()
        expect(() => registry.provideTriggerParts('core:card-added', {})).toThrow(
            /while the server code loads/
        )
    })
})

// `tsc` checks these: an action writes the cells of a table with the types, and one action can serve many triggers
test('the context of an action names the trigger, and its row has typed values', () => {
    expectTypeOf<ActionContext['trigger']>().toEqualTypeOf<{
        ref: string
        collection: string | null
    }>()
    expectTypeOf<Awaited<ReturnType<ActionContext['row']>>>().toEqualTypeOf<
        { label: string; type: FieldType; value: string | number | boolean | null }[]
    >()
})

describe('the list', () => {
    test('is in the order of the refs, for all packages', () => {
        registry.provideAutomation('zebra', triggers({ id: 'b' }, { id: 'a' }), parts)
        provide(triggers({}))
        expect(registry.catalog().triggers.map(({ ref, pkg }) => [ref, pkg])).toEqual([
            ['stub:card-added', 'stub'],
            ['zebra:a', 'zebra'],
            ['zebra:b', 'zebra'],
        ])
    })

    test('a trigger whose records belong to nobody is only for the rules of the organization', () => {
        const ofBoards = { collection: 'stub/boards' }
        provide(triggers({ id: 'a' }, { ...ofBoards, id: 'b' }, { ...ofBoards, id: 'c' }), {
            ...parts,
            triggers: { c: { owners: async () => [] } },
        })
        expect(registry.catalog().triggers.map(({ ref, orgOnly }) => [ref, orgOnly])).toEqual([
            ['stub:a', undefined],
            ['stub:b', true],
            ['stub:c', undefined],
        ])
    })

    test('recipientParams names the params that say who gets the message', () => {
        provide({ actions: [send] }, { ...parts, actions: { send: { run } } })
        expect(registry.recipientParams('stub:send')).toEqual(['to', 'copy_to'])
        expect(registry.recipientParams('stub:gone')).toEqual([])
        expect(registry.recipientParams('gone:send')).toEqual([])
    })
})
