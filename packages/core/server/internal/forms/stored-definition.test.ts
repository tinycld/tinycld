import { checkHostRecord, type Row } from '@tinycld/core/server/internal/forms/check-record'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { describe, expect, test } from 'vitest'

const base = {
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'form', 'fields', 'title', 'price', 'due', 'twice'],
}
const title = { key: 'title', label: 'Title', kind: 'text', storage: 'column' }
// The package removed `price`, and added a required `due` and a computed `twice`
const host = hostDefSchema.parse({
    ...base,
    builtin: [
        title,
        { key: 'due', label: 'Due', kind: 'date', storage: 'column', required: true },
        { key: 'twice', label: 'Twice', kind: 'computed', storage: 'column', expression: 2 },
    ],
})

const field = (key: string, kind: string, more: Row = {}) => ({
    key,
    kind,
    page: 'main',
    label: key,
    ...more,
})
const margin = field('margin', 'computed', {
    expression: { sub: [{ var: 'price' }, { var: 'cost' }] },
})
const rule = (key: string, when: Row, ...actions: Row[]) => ({
    key,
    match: 'all',
    when: [when],
    actions,
})

const definitionOf = (extra: Row = {}): FormDefinition =>
    definitionSchema.parse({
        version: 1,
        pages: [{ key: 'main', title: 'Widget' }],
        fields: [
            field('title', 'builtin'),
            field('price', 'builtin'),
            field('cost', 'number'),
            margin,
            field('why', 'text'),
        ],
        rules: [
            rule(
                'reads_price',
                { field: 'price', op: 'is_empty' },
                {
                    action: 'require',
                    field: 'why',
                }
            ),
        ],
        ...extra,
    })

function read(definition: FormDefinition) {
    const found = storedDefinition(definition, host)
    if (found === null) throw new Error('unreadable')
    return found
}

const check = (definition: FormDefinition, record: Row, old: Row | null = null) =>
    checkHostRecord({
        host,
        definition: read(definition),
        siblings: async () => [],
        record,
        old,
        client: null,
    })

describe('a stored definition follows the built-ins of its host', () => {
    const old = { title: 'a', fields: { cost: 3, margin: 7 } }

    test('a formula over a removed built-in keeps its old value', async () => {
        const record = { ...old, title: 'b', due: '', fields: { cost: 3, margin: 7 } }
        const checked = await check(definitionOf(), record, old)
        expect(checked.errors).toEqual({})
        expect(checked.record.fields).toEqual({ cost: 3, margin: 7 })
    })

    test('a rule over a removed built-in is gone', async () => {
        const { errors } = await check(definitionOf(), { title: 'n', due: '2026-01-31' })
        expect(errors).toEqual({})
    })

    test('a new built-in that is required is checked, and spares an old record', async () => {
        expect((await check(definitionOf(), { title: 'n' })).errors).toEqual({
            due: 'Due is required',
        })
        expect((await check(definitionOf(), { ...old, due: '' }, old)).errors).toEqual({})
    })

    test('a new built-in that is computed is computed', async () => {
        const record = { title: 'n', due: '2026-01-31', twice: 999 }
        expect((await check(definitionOf(), record)).record.twice).toBe(2)
    })

    test('an action on a removed built-in goes, and the rest of its rule stays', async () => {
        const definition = definitionOf({
            rules: [
                rule(
                    'targets_price',
                    { field: 'title', op: 'is_empty' },
                    { action: 'require', field: 'price' },
                    { action: 'require', field: 'why' }
                ),
            ],
            defaults: { price: 1 },
            submit: { required: ['price', 'cost'] },
        })
        const found = read(definition)
        expect(found.defaults).toEqual({})
        expect(found.submit.required).toEqual(['cost'])
        const { errors } = await check(definition, { due: '2026-01-31' })
        expect(errors).toEqual({
            'fields.cost': 'cost is required',
            'fields.why': 'why is required',
        })
    })

    test('a rule with an operator that the kind of a built-in lost does not run', async () => {
        const custom = hostDefSchema.parse({
            ...base,
            builtin: [{ ...title, kind: 'custom', component: 'TitleField' }],
        })
        const definition = definitionOf({
            rules: [
                rule(
                    'stale',
                    { field: 'title', op: 'contains', value: 'x' },
                    {
                        action: 'require',
                        field: 'why',
                    }
                ),
            ],
        })
        expect(storedDefinition(definition, custom)?.rules).toEqual([])
    })

    test('a value that is no definition is unreadable', () => {
        for (const value of [null, 'broken', { pages: [] }]) {
            expect(storedDefinition(value, host)).toBeNull()
        }
    })
})
