import {
    checkHostRecord,
    hostRowProblem,
    type Row,
} from '@tinycld/core/server/internal/forms/check-record'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { describe, expect, test } from 'vitest'

const column = (key: string, label: string, kind: string, more: Row = {}) => ({
    key,
    label,
    kind,
    ...more,
})

const lineColumns = [
    column('product', 'Product', 'text'),
    column('rate', 'Rate', 'number'),
    column('note', 'Note', 'text', { hidden: true }),
    column('taxable', 'Taxable', 'toggle'),
    column('amount', 'Amount', 'computed', { expression: { var: 'rate' } }),
]

const host = hostDefSchema.parse({
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: [
        'id',
        'title',
        'due',
        'serial',
        'count',
        'doubled',
        'total',
        'notes',
        'form',
        'fields',
    ],
    builtin: [
        { key: 'title', label: 'Title', kind: 'text', storage: 'column' },
        { key: 'due', label: 'Due', kind: 'date', storage: 'column' },
        { key: 'serial', label: 'Serial', kind: 'text', storage: 'column', maxLength: 40 },
        { key: 'count', label: 'Count', kind: 'number', storage: 'column' },
        {
            key: 'doubled',
            label: 'Doubled',
            kind: 'computed',
            storage: 'column',
            expression: { mul: [{ var: 'count' }, 2] },
        },
        {
            key: 'lines',
            label: 'Lines',
            kind: 'table',
            storage: 'rows',
            columns: lineColumns,
            rowKinds: [
                {
                    key: 'item',
                    label: 'Item',
                    addLabel: 'Add line',
                    columns: ['product', 'rate', 'note', 'taxable', 'amount'],
                },
                {
                    key: 'description',
                    label: 'Description',
                    addLabel: 'Description line',
                    columns: ['product'],
                    required: ['product'],
                    span: true,
                },
                {
                    key: 'percent',
                    label: 'Percent',
                    addLabel: 'Percent line',
                    columns: ['product', 'rate', 'note', 'taxable', 'amount'],
                    required: ['rate'],
                },
            ],
        },
        {
            key: 'total',
            label: 'Total',
            kind: 'computed',
            storage: 'column',
            expression: { sumOf: [{ var: 'lines' }, 'amount'] },
        },
        {
            key: 'notes',
            label: 'Notes',
            kind: 'markdown',
            storage: 'column',
            collaborative: true,
        },
    ],
    collaborative: { fragment: 'w/{record}/{key}.{format}' },
})

const builtins = (required: string[] = []) =>
    host.builtin.map(b => ({
        key: b.key,
        kind: 'builtin',
        page: 'main',
        label: b.label,
        required: required.includes(b.key),
    }))

const field = (key: string, label: string, kind: string, more: Row = {}) => ({
    key,
    kind,
    label,
    page: 'main',
    ...more,
})

const options = (...values: string[]) => values.map(value => ({ value, label: value }))

interface Extra {
    fields?: Row[]
    rules?: Row[]
    requiredBuiltins?: string[]
}

const formOf = ({ fields = [], rules = [], requiredBuiltins }: Extra): FormDefinition =>
    definitionSchema.parse({
        version: 1,
        pages: [{ key: 'main', title: 'Widget' }],
        fields: [...builtins(requiredBuiltins), ...fields],
        rules,
    })

const requireRule = (when: Row, target: string) => ({
    key: 'r',
    match: 'all',
    when: [when],
    actions: [{ action: 'require', field: target }],
})

interface Check {
    definition?: FormDefinition
    siblings?: (FormDefinition | null)[]
    record?: Row
    old?: Row | null
}

const plain = formOf({})

const check = ({ definition = plain, siblings = [], record = {}, old = null }: Check) =>
    checkHostRecord({
        host,
        definition,
        siblings: async () => siblings,
        record,
        old,
        client: null,
    })

const errorsOf = async (input: Check) => (await check(input)).errors

describe('an edit of a form and an old record', () => {
    const original = formOf({
        fields: [
            field('size', 'Size', 'text'),
            field('color', 'Color', 'select', { options: options('red', 'blue') }),
        ],
    })
    // Lost the field `size` and the option `red`, and has a new required field `why`
    const edited = formOf({
        fields: [
            field('color', 'Color', 'select', { options: options('blue') }),
            field('why', 'Why', 'text', { required: true }),
        ],
    })
    const old = { title: 'a', fields: { size: 'l', color: 'red' } }

    test('saves another column and keeps each value', async () => {
        const kept = await check({
            definition: edited,
            old,
            record: { ...old, title: 'b' },
        })
        expect(kept.errors).toEqual({})
        expect(kept.record.fields).toEqual(old.fields)
        expect(kept.record.title).toBe('b')
    })

    test('checks a new record against the present form', async () => {
        expect(await errorsOf({ definition: edited, record: old })).toMatchObject({
            'fields.why': 'Why is required',
            'fields.color': 'Color is not one of its options',
        })
    })

    test('refuses a change of the value of a field that the form lost', async () => {
        const record = { ...old, fields: { ...old.fields, size: 'xl' } }
        expect((await errorsOf({ definition: edited, old, record }))['fields.size']).toBe(
            'Unknown field size'
        )
        // Another form of the host still has the field, so the value follows its kind
        const input = { definition: edited, siblings: [original], old }
        expect(await errorsOf({ ...input, record })).toEqual({})
        expect(await errorsOf({ ...input, record: { fields: { size: 3 } } })).toEqual({
            'fields.size': 'Size must be text',
        })
    })

    test('reads the other forms only until it knows the answer', async () => {
        let reads = 0
        async function* forms() {
            for (const form of [edited, original, edited]) {
                reads++
                yield form
            }
        }
        const record = { ...old, fields: { ...old.fields, size: 'xl' } }
        const checked = await checkHostRecord({
            host,
            definition: edited,
            siblings: forms,
            record,
            old,
            client: null,
        })
        expect(checked.errors).toEqual({})
        expect(reads).toBe(2)
    })

    test('reads the other forms only for a key that the form does not have', async () => {
        let reads = 0
        const run = (record: Row) =>
            checkHostRecord({
                host,
                definition: edited,
                siblings: async () => {
                    reads++
                    throw new Error('no connection')
                },
                record,
                old,
                client: null,
            })
        await run({ ...old, title: 'c' })
        await run({ fields: { ...old.fields, color: 'blue' } })
        expect(reads).toBe(0)
        // A look-up that fails is an error of the write, not an unknown field
        await expect(run({ fields: { ...old.fields, size: 'xl' } })).rejects.toThrow(
            'no connection'
        )
    })

    test('refuses to empty a required field', async () => {
        const filled = { fields: { why: 'because', color: 'blue' } }
        expect(
            await errorsOf({
                definition: edited,
                old: filled,
                record: { fields: { color: 'blue' } },
            })
        ).toEqual({ 'fields.why': 'Why is required' })
        expect(
            await errorsOf({
                definition: edited,
                old: filled,
                record: { fields: { why: '', color: 'blue' } },
            })
        ).toEqual({ 'fields.why': 'Why is required' })
    })

    const ruled = formOf({
        fields: [field('kind', 'Kind', 'text'), field('why', 'Why', 'text')],
        rules: [requireRule({ field: 'kind', op: 'eq', value: 'b' }, 'why')],
    })

    test('requires a field that a changed value makes required', async () => {
        expect(
            await errorsOf({
                definition: ruled,
                old: { fields: { kind: 'a' } },
                record: { fields: { kind: 'b' } },
            })
        ).toEqual({ 'fields.why': 'Why is required' })
        expect(await errorsOf({ definition: ruled, record: { fields: { kind: 'b' } } })).toEqual({
            'fields.why': 'Why is required',
        })
        expect(await errorsOf({ definition: ruled, record: { fields: { kind: 'a' } } })).toEqual({})
    })

    test('leaves empty a field that was already required and empty', async () => {
        const stale = { fields: { kind: 'b' } }
        expect(await errorsOf({ definition: ruled, old: stale, record: stale })).toEqual({})
    })

    test('saves an old record whose values are over a new limit', async () => {
        const tight = formOf({
            fields: [field('count_of', 'Count', 'number', { min: 0, max: 5 })],
        })
        const old = { title: 'a', fields: { count_of: 9 } }
        expect(await errorsOf({ definition: tight, old, record: { ...old, title: 'b' } })).toEqual(
            {}
        )
        expect(
            await errorsOf({ definition: tight, old, record: { fields: { count_of: 8 } } })
        ).toEqual({ 'fields.count_of': 'Count is above its maximum' })
        expect(await errorsOf({ definition: tight, record: { fields: { count_of: -1 } } })).toEqual(
            {
                'fields.count_of': 'Count is below its minimum',
            }
        )
    })
})

describe('the kind of a value', () => {
    const form = formOf({
        fields: [
            field('nick', 'Nick', 'text', { maxLength: 5 }),
            field('tags', 'Tags', 'select', { multiple: true, options: options('a') }),
            field('one', 'One', 'select', { options: options('a') }),
            field('assignee', 'Assignee', 'user'),
            field('helpers', 'Helpers', 'user', { multiple: true }),
            field('flag', 'Flag', 'toggle'),
            field('todo', 'Todo', 'checklist'),
            field('body', 'Body', 'markdown', { collaborative: true, maxLength: 5 }),
            field('when', 'When', 'date'),
            field('size', 'Size', 'number'),
        ],
    })

    test.each([
        ['nick', 'toolong', 'Nick is too long: at most 5 characters'],
        ['nick', 3, 'Nick must be text'],
        ['tags', 'a', 'Tags must be a list'],
        ['tags', ['z'], 'Tags has a value that is not an option'],
        ['one', ['a'], 'One is not one of its options'],
        ['assignee', 5, 'Assignee must be an id'],
        ['helpers', 'u1', 'Helpers must be a list'],
        ['helpers', [5], 'Helpers must be a list of ids'],
        ['flag', 'yes', 'Flag must be on or off'],
        ['todo', 'x', 'Todo must be a list'],
        ['todo', ['x'], 'Todo has a bad item'],
        ['todo', [{ title: 'x' }], 'Todo has an item without an id'],
        ['body', 3, 'Body must be text'],
        ['size', 'many', 'Size must be a number'],
        ['when', 'tomorrow', 'When must be a date (YYYY-MM-DD)'],
        ['when', '2026-1-31', 'When must be a date (YYYY-MM-DD)'],
        ['when', '2026-01-31 09:30', 'When must be a date (YYYY-MM-DD)'],
        ['when', 5, 'When must be a date (YYYY-MM-DD)'],
        ['when', '2026-02-30', 'When must be a date (YYYY-MM-DD)'],
        ['when', '2026-99-99', 'When must be a date (YYYY-MM-DD)'],
        ['when', '2026-02-30T09:30', 'When must be a date (YYYY-MM-DD)'],
        ['size', Number.POSITIVE_INFINITY, 'Size must be a number'],
        ['size', Number.NaN, 'Size must be a number'],
        ['todo', [{ id: '1', text: { a: 1 }, done: false }], 'Todo has a bad item'],
        ['todo', [{ id: '1', text: 'a', done: 'yes' }], 'Todo has a bad item'],
        ['todo', [{ id: '1', text: 'a', done: false, x: 'y' }], 'Todo has a bad item'],
        ['todo', [{ id: '1', done: false }], 'Todo has a bad item'],
        ['ghost', 1, 'Unknown field ghost'],
        // A name of `Object.prototype` is a key as any other
        ['constructor', 1, 'Unknown field constructor'],
        ['title', 'x', 'title is a built-in field and is not stored here'],
    ])('refuses %s: %j', async (key, value, message) => {
        expect(await errorsOf({ definition: form, record: { fields: { [key]: value } } })).toEqual({
            [`fields.${key}`]: message,
        })
    })

    test.each(['2026-01-31', '2026-01-31T09:30', '2028-02-29'])('takes the date %s', async when => {
        expect(await errorsOf({ definition: form, record: { fields: { when } } })).toEqual({})
    })

    test('limits the text of an item of a checklist', async () => {
        const todo = [{ id: '1', text: 'a'.repeat(10_001), done: false }]
        expect(await errorsOf({ definition: form, record: { fields: { todo } } })).toEqual({
            'fields.todo': 'Todo is too long: at most 10,000 characters',
        })
    })

    test('takes the items of a checklist as the input makes them', async () => {
        const todo = [{ id: '1', text: 'Buy paint', done: true }]
        expect(await errorsOf({ definition: form, record: { fields: { todo } } })).toEqual({})
    })

    test('refuses custom fields that are no object', async () => {
        for (const fields of ['x', [1]]) {
            expect(await errorsOf({ record: { fields } })).toEqual({
                fields: 'Custom fields must be an object',
            })
        }
        expect((await check({ record: { fields: null } })).record.fields).toBeNull()
    })

    test('takes a value of a list that a rule gives, and only while the rule is active', async () => {
        const ruled = formOf({
            fields: [
                field('severity', 'Severity', 'select', { options: options('low', 'high') }),
                field('tags', 'Tags', 'select', { multiple: true, options: options('a') }),
            ],
            rules: [
                {
                    key: 'r',
                    match: 'all',
                    when: [{ field: 'severity', op: 'is', value: 'high' }],
                    actions: [{ action: 'set_options', field: 'tags', options: options('z') }],
                },
            ],
        })
        const run = (severity: string) =>
            errorsOf({ definition: ruled, record: { fields: { severity, tags: ['z'] } } })
        expect(await run('high')).toEqual({})
        expect(await run('low')).toEqual({
            'fields.tags': 'Tags has a value that is not an option',
        })
    })

    test('limits the text of a built-in column, and leaves a stored value', async () => {
        const long = 'x'.repeat(41)
        expect(await errorsOf({ record: { serial: long } })).toEqual({
            serial: 'Serial is too long: at most 40 characters',
        })
        expect(await errorsOf({ record: { serial: 'x'.repeat(40) } })).toEqual({})
        const old = { serial: long, title: 'a' }
        expect(await errorsOf({ old, record: { ...old, title: 'b' } })).toEqual({})
        expect(await errorsOf({ old, record: { serial: 'y'.repeat(41) } })).toEqual({
            serial: 'Serial is too long: at most 40 characters',
        })
    })
})

describe('required built-ins', () => {
    const byRule = formOf({
        fields: [field('kind', 'Kind', 'text')],
        rules: [requireRule({ field: 'kind', op: 'eq', value: 'b' }, 'due')],
    })

    test('a column is checked, also when a rule requires it', async () => {
        expect(await errorsOf({ definition: byRule, record: { fields: { kind: 'b' } } })).toEqual({
            due: 'Due is required',
        })
        const form = formOf({ requiredBuiltins: ['due'] })
        expect(await errorsOf({ definition: form })).toEqual({ due: 'Due is required' })
        const old = { due: '2026-03-01' }
        expect(await errorsOf({ definition: form, old, record: { due: '' } })).toEqual({
            due: 'Due is required',
        })
    })

    test('rows and the text of an editor room are not in the write', async () => {
        const form = formOf({ requiredBuiltins: ['lines', 'notes'] })
        expect(await errorsOf({ definition: form })).toEqual({})
    })
})

describe('computed values', () => {
    const invoice = formOf({
        fields: [
            field('tax_pct', 'Tax', 'number'),
            field('items', 'Items', 'table', {
                columns: [
                    column('qty', 'Qty', 'number'),
                    column('rate', 'Rate', 'number'),
                    column('amount', 'Amount', 'computed', {
                        expression: { mul: [{ var: 'qty' }, { var: 'rate' }] },
                    }),
                ],
            }),
            field('subtotal', 'Subtotal', 'computed', {
                expression: { sumOf: [{ var: 'items' }, 'amount'] },
            }),
            field('tax', 'Tax amount', 'computed', {
                expression: { div: [{ mul: [{ var: 'subtotal' }, { var: 'tax_pct' }] }, 100] },
            }),
        ],
    })
    const run = async (fields: Row, old: Row | null = null) => {
        const checked = await check({ definition: invoice, old, record: { fields } })
        expect(checked.errors).toEqual({})
        return checked.record.fields as Row
    }

    test('are computed, also over the values that a client sends', async () => {
        const items = [
            { id: 'a', qty: 2, rate: 1999 },
            { id: 'b', qty: 1, rate: 2 },
        ]
        const fields = await run({ tax_pct: 10, items, subtotal: 1, tax: 1 })
        expect(fields).toMatchObject({ subtotal: 4000, tax: 400 })
        expect((fields.items as Row[])[0]?.amount).toBe(3998)
    })

    test('are computed again at an update', async () => {
        const old = { fields: await run({ tax_pct: 10, items: [{ id: 'a', qty: 1, rate: 100 }] }) }
        const fields = await run(
            { tax_pct: 10, items: [{ id: 'a', qty: 3, rate: 100 }], subtotal: 1 },
            old
        )
        expect(fields.subtotal).toBe(300)
    })

    test('read a table with no value as no rows', async () => {
        expect(await run({ tax_pct: 10, subtotal: 999, tax: 5 })).toEqual({
            tax_pct: 10,
            subtotal: 0,
            tax: 0,
        })
    })

    test('keep the other values when a result is not finite', async () => {
        const items = [
            { id: 'a', qty: 1e200, rate: 1e200 },
            { id: 'b', qty: 2, rate: 3 },
        ]
        const fields = await run({ tax_pct: 10, items })
        expect(fields).toMatchObject({ tax_pct: 10, subtotal: 6 })
        expect((fields.items as Row[]).map(row => row.amount)).toEqual([0, 6])
    })

    test('of a column are set, and one over the rows of the host stays as written', async () => {
        const checked = await check({ record: { count: 4, total: 777 } })
        expect(checked.record).toMatchObject({ doubled: 8, total: 777 })
    })

    test.each([
        [[{ qty: 1 }], 'Items has a row without an id'],
        [[{ id: 1 }], 'Items has a row without an id'],
        [[{ id: 'a', ghost: 1 }], 'Items has an unknown column ghost'],
        [[{ id: 'a', qty: 'two' }], 'Items: Qty must be a number'],
        ['x', 'Items must be a list of rows'],
        [['x'], 'Items has a bad row'],
    ])('refuse the table %j', async (items, message) => {
        expect(await errorsOf({ definition: invoice, record: { fields: { items } } })).toEqual({
            'fields.items': message,
        })
    })
})

describe('the columns of a table field', () => {
    const lines = (...columns: Row[]) =>
        formOf({
            fields: [field('items', 'Items', 'table', { columns }), field('n', 'N', 'number')],
        })
    const qty = column('qty', 'Qty', 'number')
    const rate = column('rate', 'Rate', 'number')
    const amount = (expression: Row) => column('amount', 'Amount', 'computed', { expression })

    describe('an old row keeps a cell of a removed column', () => {
        const edited = lines(qty, rate, amount({ mul: [{ var: 'qty' }, { var: 'rate' }, 2] }))
        const row = { id: 'a', qty: 2, rate: 3, memo: 'old', amount: 6 }
        const old = { fields: { n: 1, items: [row] } }
        const run = (items: Row[]) =>
            check({ definition: edited, old, record: { fields: { n: 2, items } } })

        test('after a change of a formula', async () => {
            const checked = await run([row])
            expect(checked.errors).toEqual({})
            expect(checked.record.fields).toEqual({ n: 2, items: [{ ...row, amount: 12 }] })
        })

        test('when a row is added', async () => {
            expect((await run([row, { id: 'b', qty: 1, rate: 1 }])).errors).toEqual({})
        })

        test.each([
            [{ ...row, memo: 'new' }, 'Items has an unknown column memo'],
            [{ ...row, qty: 'two' }, 'Items: Qty must be a number'],
            [{ id: 'c', qty: 1, memo: 'old' }, 'Items has an unknown column memo'],
        ])('but a changed cell is checked: %j', async (changed, message) => {
            expect((await run([changed])).errors).toEqual({ 'fields.items': message })
        })
    })

    const form = lines(
        qty,
        { ...rate, required: true },
        column('memo', 'Memo', 'text', { required: true }),
        column('note', 'Note', 'text', { required: true, hidden: true })
    )

    test.each([
        [{ id: 'a', memo: 'm' }, 'Items: Rate is required'],
        [{ id: 'a', rate: null, memo: 'm' }, 'Items: Rate is required'],
        [{ id: 'a', rate: 1, memo: '' }, 'Items: Memo is required'],
        [{ id: 'a', rate: 1, memo: '  ' }, 'Items: Memo is required'],
    ])('a required column refuses %j', async (row, message) => {
        expect(await errorsOf({ definition: form, record: { fields: { items: [row] } } })).toEqual({
            'fields.items': message,
        })
    })

    test('a hidden required column is not checked', async () => {
        const items = [{ id: 'a', rate: 0, memo: 'm' }]
        expect(await errorsOf({ definition: form, record: { fields: { items } } })).toEqual({})
    })

    test('a column that becomes required spares the old rows', async () => {
        const later = lines(qty, { ...rate, required: true })
        const old = { fields: { items: [{ id: 'a', qty: 2 }] } }
        const run = (...items: Row[]) =>
            errorsOf({ definition: later, old, record: { fields: { items } } })
        expect(await run({ id: 'a', qty: 2 }, { id: 'b', qty: 1, rate: 1 })).toEqual({})
        expect(await run({ id: 'a', qty: 2 }, { id: 'c', qty: 1 })).toEqual({
            'fields.items': 'Items: Rate is required',
        })
    })
})

// The server knows only UTC. A rule of `today` could refuse a correct record near midnight, and a rule of `me` would
// differ between two persons. No definition can have one, so the check reads neither
test.each([{ today: [] }, { me: [] }])('a condition cannot compare with %j', value => {
    const rule = requireRule({ field: 'when', op: 'before', value }, 'why')
    expect(() =>
        formOf({
            fields: [field('when', 'When', 'date'), field('why', 'Why', 'text')],
            rules: [rule],
        })
    ).toThrow('value')
})

describe('the persons of a write', () => {
    const form = formOf({
        fields: [
            field('who', 'Who', 'user'),
            field('helpers', 'Helpers', 'user', { multiple: true }),
        ],
    })
    const peopleOf = async (fields: Row, old: Row | null = null) =>
        (await check({ definition: form, old, record: { fields } })).people

    test('are the ids that are new', async () => {
        expect(await peopleOf({ who: 'a', helpers: ['b', 'c'] })).toEqual([
            { key: 'fields.who', label: 'Who', ids: ['a'] },
            { key: 'fields.helpers', label: 'Helpers', ids: ['b', 'c'] },
        ])
        const old = { fields: { who: 'gone', helpers: ['b'] } }
        expect(await peopleOf({ who: 'gone', helpers: ['b'] }, old)).toEqual([])
        expect(await peopleOf({ who: 'gone', helpers: ['b', 'c'] }, old)).toEqual([
            { key: 'fields.helpers', label: 'Helpers', ids: ['c'] },
        ])
        expect(await peopleOf({ who: '', helpers: null })).toEqual([])
    })
})

describe('the persons of the cells of a table', () => {
    const crew = field('crew', 'Crew', 'table', {
        columns: [column('who', 'Who', 'user'), column('note', 'Note', 'text')],
    })
    const form = formOf({ fields: [field('lead', 'Lead', 'user'), crew] })
    const run = (fields: Row, old: Row | null = null) =>
        check({ definition: form, old, record: { fields } })

    test('are those of the new and the changed cells', async () => {
        const rows = [
            { id: '1', who: 'a' },
            { id: '2', who: 'gone' },
            { id: '3', who: null },
            { id: '4', who: 'a' },
        ]
        expect((await run({ crew: rows })).people).toEqual([
            { key: 'fields.crew', label: 'Crew', ids: ['a', 'gone'] },
        ])
        // A person who left does not block a save of the rows that they are in
        const next = [
            { id: '1', who: 'b' },
            { id: '2', who: 'gone', note: 'x' },
            { id: '5', who: 'c' },
        ]
        expect((await run({ crew: next }, { fields: { crew: rows } })).people).toEqual([
            { key: 'fields.crew', label: 'Crew', ids: ['b', 'c'] },
        ])
    })

    test('count with those of the fields, at most 100', async () => {
        const rows = Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, who: `u${i}` }))
        expect((await run({ crew: rows })).errors).toEqual({})
        expect((await run({ lead: 'x', crew: rows })).errors).toEqual({
            'fields.crew': 'Crew: one save can add at most 100 persons',
        })
    })

    test('a cell is one id', async () => {
        expect((await run({ crew: [{ id: '1', who: ['a'] }] })).errors).toEqual({
            'fields.crew': 'Crew: Who must be an id',
        })
    })

    test('a list of persons has each one time', async () => {
        const many = formOf({
            fields: [field('helpers', 'Helpers', 'user', { multiple: true })],
        })
        const record = { fields: { helpers: ['a', 'a'] } }
        expect(await errorsOf({ definition: many, record })).toEqual({
            'fields.helpers': 'Helpers names a person two times',
        })
    })
})

describe('what a client cannot set', () => {
    // `twice` is computed over the rows of the host, so no write of a client can compute it
    const served = formOf({
        fields: [
            field('twice', 'Twice', 'computed', { expression: { mul: [{ var: 'total' }, 2] } }),
            field('body', 'Body', 'markdown', { collaborative: true }),
            field('size', 'Size', 'number'),
        ],
    })
    const without = formOf({ fields: [field('size', 'Size', 'number')] })
    const old = { fields: { twice: 8, body: 'room', size: 1 } }

    interface Write {
        definition: FormDefinition
        oldForm?: FormDefinition | null
        siblings?: (FormDefinition | null)[]
        fields: Row | null
        stored?: Row | null
    }
    const write = ({ definition, oldForm, siblings = [], fields, stored = old }: Write) =>
        checkHostRecord({
            host,
            definition,
            siblings: async () => siblings,
            record: { fields },
            old: stored,
            client: { oldForm: oldForm === undefined ? definition : oldForm },
        })

    test('a value of the server in the old form, when the write changes the form', async () => {
        const checked = await write({
            definition: without,
            oldForm: served,
            fields: { twice: 999, body: 'stale', size: 2 },
        })
        expect(checked.errors).toEqual({})
        expect(checked.record.fields).toEqual({ twice: 8, body: 'room', size: 2 })
    })

    const notInForm = (key: string, label = key) => ({
        notInForm: key,
        errors: {
            [`fields.${key}`]: `"${label}" is not a field of the form of this record now, so these changes were not saved.`,
        },
    })

    test('a stored key that the form does not have: a change is refused, no value keeps it', async () => {
        const changed = await write({ definition: without, fields: { twice: 8, body: 'stale' } })
        expect(changed).toMatchObject(notInForm('body'))
        expect(changed.missing).toEqual([])
        const left = await write({ definition: without, fields: { twice: 8, size: 2 } })
        expect(left.errors).toEqual({})
        expect(left.record.fields).toEqual({ twice: 8, body: 'room', size: 2 })
        // For the log
        expect(left.missing).toEqual(['body'])
    })

    test('a change of a field that only the old form has is refused by its label', async () => {
        const wide = formOf({ fields: [field('height', 'Height of it', 'number')] })
        const checked = await write({
            definition: without,
            oldForm: wide,
            stored: { fields: { height: 1 } },
            fields: { height: 2 },
        })
        expect(checked).toMatchObject(notInForm('height', 'Height of it'))
    })

    test('the size counts what the write stores, with the computed cells', async () => {
        const table = formOf({
            fields: [
                field('items', 'Items', 'table', {
                    columns: [
                        column('qty', 'Qty', 'number'),
                        column('twice', 'Twice', 'computed', {
                            expression: { mul: [{ var: 'qty' }, 2] },
                        }),
                    ],
                }),
            ],
        })
        const run = (count: number, hasSizeLimit: boolean) => {
            const items = Array.from({ length: count }, (_, i) => ({ id: `${i}`, qty: 1 }))
            const input = { host, definition: table, siblings: async () => [], old: null }
            const record = { fields: { items } }
            return checkHostRecord({ ...input, record, client: { oldForm: null }, hasSizeLimit })
        }
        // A row has 3 values as the client sends it, and 4 with its computed cell
        expect((await run(1_499, true)).errors).toEqual({})
        expect((await run(1_500, true)).errors).toEqual({
            'fields.items': expect.stringContaining('6,002 values of at most 6,000'),
        })
        expect((await run(1_500, false)).errors).toEqual({})
    })

    test('a new key that the form does not have is refused, with no read of another form', async () => {
        for (const stored of [{ fields: { size: 1 } }, null]) {
            const checked = await checkHostRecord({
                host,
                definition: without,
                siblings: async () => {
                    throw new Error('a client write reads no other form')
                },
                record: { fields: { body: 'late', size: 2 } },
                old: stored,
                client: { oldForm: without },
            })
            expect(checked).toMatchObject(notInForm('body'))
        }
    })

    test('a value that becomes collaborative in the new form', async () => {
        const plainBody = formOf({ fields: [field('body', 'Body', 'markdown')] })
        const change = { definition: served, oldForm: plainBody }
        expect(
            (await write({ ...change, stored: { fields: {} }, fields: { body: 'late' } })).record
                .fields
        ).toEqual({})
        expect(
            (await write({ ...change, stored: { fields: { body: 'a' } }, fields: { body: 'b' } }))
                .record.fields
        ).toEqual({ body: 'a' })
    })

    test('a stored value that the form does not have stays when the write leaves it out', async () => {
        for (const fields of [{}, null]) {
            const checked = await write({ definition: without, fields })
            expect(checked.errors).toEqual({})
            // `size` is of the form, so the write can leave it out
            expect(checked.record.fields).toEqual({ twice: 8, body: 'room' })
        }
    })

    test('the server can set each value', async () => {
        const checked = await check({ definition: without, siblings: [served], old, record: {} })
        expect(checked.record.fields).toBeUndefined()
        const set = await check({
            definition: without,
            siblings: [served],
            old,
            record: { fields: { twice: 999 } },
        })
        expect(set.record.fields).toEqual({ twice: 999 })
    })

    test('for server code, another form that cannot be read refuses only a key that no form has', async () => {
        const server = (fields: Row) =>
            check({ definition: without, siblings: [null, served], old, record: { fields } })
        const found = await server({ twice: 999, size: 1 })
        expect(found.errors).toEqual({})
        expect(found.isUnreadable).toBe(false)
        const lost = await server({ ghost: 1 })
        expect(lost.isUnreadable).toBe(true)
        expect(lost.errors).toEqual({ 'fields.ghost': 'The form of this record cannot be read.' })
    })
})

// Its guard is the field rule of the package, which runs before the hook
describe('a computed column over the rows of the host', () => {
    test('stays as a client gives it', async () => {
        const checked = await checkHostRecord({
            host,
            definition: plain,
            siblings: async () => [],
            record: { total: 800 },
            old: { total: 8 },
            client: { oldForm: plain },
        })
        expect(checked.record.total).toBe(800)
    })

    test.each([
        ['a client', { oldForm: null }],
        ['server code', null],
    ])('of a new record with no value is 0, for %s', async (_, client) => {
        for (const record of [{}, { total: null }]) {
            const made = await checkHostRecord({
                host,
                definition: plain,
                siblings: async () => [],
                record,
                old: null,
                client,
            })
            expect(made.record.total).toBe(0)
        }
    })
})

describe('the rows of a table and the persons of one write', () => {
    const form = formOf({
        fields: [
            field('items', 'Items', 'table', { columns: [column('qty', 'Qty', 'number')] }),
            field('who', 'Who', 'user'),
            field('helpers', 'Helpers', 'user', { multiple: true }),
        ],
    })
    const twice = [
        { id: 'a', qty: 1 },
        { id: 'a', qty: 2 },
    ]

    test('a row id that occurs two times is refused', async () => {
        const errors = await errorsOf({ definition: form, record: { fields: { items: twice } } })
        expect(errors).toEqual({ 'fields.items': 'Items has two rows with the same id' })
    })

    test('a stored value that already has one can change', async () => {
        const old = { fields: { items: twice } }
        const items = [...twice, { id: 'b', qty: 3 }]
        expect(await errorsOf({ definition: form, old, record: { fields: { items } } })).toEqual({})
    })

    const ids = (count: number) => Array.from({ length: count }, (_, at) => `u${at}`)

    test('each new id is there one time', async () => {
        const fields = { who: 'a', helpers: ['b', 'b', 'a'] }
        expect((await check({ definition: form, record: { fields } })).people).toEqual([
            { key: 'fields.who', label: 'Who', ids: ['a'] },
            { key: 'fields.helpers', label: 'Helpers', ids: ['b', 'a'] },
        ])
    })

    test('a write adds at most 100 persons', async () => {
        const run = (fields: Row) => errorsOf({ definition: form, record: { fields } })
        expect(await run({ who: 'u0', helpers: ids(100) })).toEqual({})
        expect(await run({ who: 'x', helpers: ids(100) })).toEqual({
            'fields.helpers': 'Helpers: one save can add at most 100 persons',
        })
    })
})

describe('the problem of a row of a host table', () => {
    const problem = (row: Row) => hostRowProblem(host, 'lines', row)

    test.each(['', '   ', null, undefined])('a required column of the kind: %j', product => {
        expect(problem({ id: 'd', kind: 'description', product })).toBe('Product is required')
    })

    test('a filled row has none', () => {
        expect(problem({ id: 'd', kind: 'description', product: 'Labor' })).toBeNull()
        expect(problem({ id: 'i', kind: 'item', product: '  ', rate: 5 })).toBeNull()
    })

    test('a hidden, toggle or computed column is never required', () => {
        const row = { id: 'p', kind: 'percent', product: 'Off', rate: 10, note: '', taxable: false }
        expect(problem(row)).toBeNull()
        expect(problem({ ...row, rate: null })).toBe('Rate is required')
    })

    test.each([undefined, '', 'other'])('the kind %j is unknown', kind => {
        expect(problem({ id: 'r', kind })).toMatch(/^Lines: unknown row kind/)
    })

    test('a table with no kinds checks each column in order', () => {
        const flat = hostDefSchema.parse({
            ...host,
            key: 'formsstub:bill',
            builtin: [
                {
                    key: 'lines',
                    label: 'Lines',
                    kind: 'table',
                    storage: 'rows',
                    columns: [
                        column('product', 'Product', 'text', { required: true }),
                        column('rate', 'Rate', 'number', { required: true }),
                    ],
                },
            ],
            collaborative: undefined,
        })
        expect(hostRowProblem(flat, 'lines', { id: 'r', rate: null })).toBe('Product is required')
        expect(() => hostRowProblem(flat, 'ghost', {})).toThrow('ghost')
    })
})
