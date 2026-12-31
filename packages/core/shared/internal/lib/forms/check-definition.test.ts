import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { describe, expect, it } from 'vitest'
import { definitionProblems } from './check-definition'
import { DEFINITION_MAX_BYTES, isDefinitionTooLarge } from './definition-size'
import { widgetHost } from './fixtures/widget'

const main = { key: 'main', title: 'Main' }
const builtins = () => defaultDefinitionFor(widgetHost).fields

/** A valid form of the widget host, with `extra` fields after its built-ins. */
function definitionWith(extra: unknown[] = [], rest: Record<string, unknown> = {}) {
    return {
        version: 1,
        pages: [main],
        fields: [...builtins(), ...extra],
        ...rest,
    }
}

const at = builtins().length
const custom = (key: string, extra: Record<string, unknown> = {}) => ({
    key,
    kind: 'text',
    page: 'main',
    label: key,
    ...extra,
})
const problemsOf = (raw: unknown, host = widgetHost) => definitionProblems(raw, host).problems
const ruleWith = (when: unknown, action: unknown) => ({
    rules: [{ key: 'r1', when: [when], actions: [action] }],
})
const nameEmpty = { field: 'name', op: 'is_empty' }

describe('definitionProblems', () => {
    it('gives the parsed definition and no problem for a valid one', () => {
        const raw = definitionWith([custom('custom_a')])
        expect(definitionProblems(raw, widgetHost)).toEqual({
            definition: definitionSchema.parse(raw),
            problems: {},
        })
    })

    it('gives no definition for a definition with a problem', () => {
        expect(definitionProblems({ version: 1 }, widgetHost).definition).toBeNull()
        expect(
            definitionProblems(definitionWith([custom('Bad')]), widgetHost).definition
        ).toBeNull()
    })

    it('keys each problem by its path', () => {
        const raw = definitionWith()
        raw.fields = [
            ...builtins().slice(0, 1),
            custom('Email'),
            custom('choice', { kind: 'select', options: [] }),
            ...builtins().slice(1),
        ]
        expect(Object.keys(problemsOf(raw))).toEqual([
            'definition.fields.1.key',
            'definition.fields.2.options',
        ])
    })

    it('names the bad value and what is allowed', () => {
        const got = problemsOf({
            version: 1,
            pages: [main],
            fields: [
                custom('Email'),
                custom('phone', { kind: 'telephone' }),
                custom('notes2', { page: 'extra' }),
            ],
        })
        expect(got['definition.fields.0.key']).toContain('"Email"')
        expect(got['definition.fields.0.key']).toContain('lowercase')
        expect(got['definition.fields.1.kind']).toContain('"telephone"')
        expect(got['definition.fields.1.kind']).toContain('text, textarea, number')
        expect(got['definition.fields.2.page']).toContain('Pages: main')
    })

    it('lists the kinds of this host only for an unknown kind', () => {
        const narrow = hostDefSchema.parse({ ...widgetHost, kinds: ['text', 'number'] })
        const got = problemsOf(definitionWith([custom('a', { kind: 'telephone' })]), narrow)
        expect(got[`definition.fields.${at}.kind`]).toContain('Kinds: text, number;')
        expect(got[`definition.fields.${at}.kind`]).not.toContain('markdown')
    })

    it('refuses a kind that the host does not allow', () => {
        const narrow = hostDefSchema.parse({ ...widgetHost, kinds: ['text'] })
        const got = problemsOf(definitionWith([custom('who', { kind: 'user' })]), narrow)
        expect(got[`definition.fields.${at}.kind`]).toContain('not allowed')
    })

    it('refuses a custom field with the key of a built-in', () => {
        const without = { ...definitionWith(), fields: [...builtins().slice(0, -1), custom('due')] }
        const got = problemsOf(without)
        expect(got[`definition.fields.${at - 1}.key`]).toContain('is a built-in field')
    })

    it('refuses a collaborative field for a host without that support', () => {
        const plain = hostDefSchema.parse({
            ...widgetHost,
            collaborative: undefined,
            builtin: widgetHost.builtin.map(b => ({ ...b, collaborative: false })),
        })
        const got = problemsOf(
            definitionWith([custom('body', { kind: 'markdown', collaborative: true })]),
            plain
        )
        expect(got[`definition.fields.${at}.collaborative`]).toContain('collaborative')
    })

    it('refuses a page key that is used two times', () => {
        const got = problemsOf({ ...definitionWith(), pages: [main, main] })
        expect(Object.keys(got)).toEqual(['definition.pages.1.key'])
    })

    it('names the operators of the kind', () => {
        const got = problemsOf(
            definitionWith(
                [custom('when', { kind: 'date' })],
                ruleWith(
                    { field: 'when', op: 'contains', value: 'x' },
                    { action: 'show', field: 'when' }
                )
            )
        )
        const message = got['definition.rules.0.when.0.op']
        expect(message).toContain('contains is not valid for a date field')
        expect(message).toContain('before')
    })

    it.each([
        ['definition.fields.6.key', definitionWith([custom('position')])],
        [
            'definition.rules.0.when.0.op',
            definitionWith(
                [],
                ruleWith(
                    { field: 'due', op: 'contains', value: 'x' },
                    { action: 'hide', field: 'owner' }
                )
            ),
        ],
        [
            'definition.rules.0.actions.0.field',
            definitionWith(
                [],
                ruleWith({ field: 'due', op: 'is_empty' }, { action: 'hide', field: 'ghost' })
            ),
        ],
        ['definition.fields', { ...definitionWith(), fields: builtins().slice(0, -1) }],
        ['definition.defaults.due', definitionWith([], { defaults: { due: { var: 'x' } } })],
        ['definition.submit.required.0', definitionWith([], { submit: { required: ['ghost'] } })],
        ['definition.version', { ...definitionWith(), version: 2 }],
    ])('gives one problem at %s', (path, raw) => {
        expect(Object.keys(problemsOf(raw))).toEqual([path])
    })

    const expressions = [
        '2026-01-31',
        3,
        true,
        null,
        ['a', 'b'],
        { today: [] },
        { me: [] },
        { addDays: [{ today: [] }, 21] },
        { addDays: ['2026-01-31', -3] },
    ]
    const notExpressions = [
        { var: 'x' },
        { today: [1] },
        { addDays: [{ me: [] }, 2] },
        { addDays: [{ today: [] }, 1.5] },
        { addDays: ['soon', 2] },
        { today: [], me: [] },
        [1],
        { addDays: [{ addDays: [{ today: [] }, 1] }, 1] },
    ]
    const withExpression = (value: unknown) => [
        definitionWith([], { defaults: { due: value } }),
        definitionWith([], ruleWith(nameEmpty, { action: 'set_value', field: 'due', value })),
    ]

    it.each(expressions)('accepts the expression %j', value => {
        for (const raw of withExpression(value)) expect(problemsOf(raw)).toEqual({})
    })

    it.each(notExpressions)('refuses the expression %j', value => {
        const [asDefault, asSetValue] = withExpression(value).map(raw => problemsOf(raw))
        expect(asDefault?.['definition.defaults.due']).toContain('supported expression')
        expect(asSetValue?.['definition.rules.0.actions.0.value']).toContain('supported expression')
    })

    it('refuses a rule that hides a required built-in, also through its page', () => {
        const pages = [main, { key: 'more', title: 'More' }]
        const when = { field: 'due', op: 'is_empty' }
        const hidden = (action: unknown) =>
            problemsOf({ ...definitionWith([], ruleWith(when, action)), pages })
        expect(hidden({ action: 'hide', field: 'name' })).toEqual({
            'definition.rules.0.actions.0.field': 'cannot hide required field name',
        })
        expect(hidden({ action: 'hide', page: 'main' })).toEqual({
            'definition.rules.0.actions.0.page': 'page main holds required field name',
        })
        expect(hidden({ action: 'hide', page: 'more' })).toEqual({})
    })

    it('reports a hidden required built-in one time, not also as missing', () => {
        const raw = definitionWith()
        raw.fields = builtins().map(f => (f.key === 'name' ? { ...f, hidden: true } : f))
        expect(Object.keys(problemsOf(raw))).toEqual(['definition.fields.0.hidden'])
    })

    it('lists each missing built-in', () => {
        const got = problemsOf({ version: 1, pages: [main], fields: [] })
        for (const { key } of widgetHost.builtin) expect(got['definition.fields']).toContain(key)
    })

    it('reports only the problem of an invalid field, not the references to it', () => {
        const got = problemsOf(
            definitionWith([custom('phone', { kind: 'telephone' })], {
                ...ruleWith(
                    { field: 'phone', op: 'is_empty' },
                    { action: 'require', field: 'phone' }
                ),
                defaults: { phone: 'x' },
                submit: { required: ['phone'] },
            })
        )
        expect(Object.keys(got)).toEqual([`definition.fields.${at}.kind`])
    })

    it('keeps the index of a field after an invalid field', () => {
        const got = problemsOf(
            definitionWith([
                custom('Bad'),
                custom('total', { kind: 'computed', expression: { mul: [{ var: 'ghost' }, 2] } }),
            ])
        )
        expect(got[`definition.fields.${at + 1}.expression`]).toContain('Fields: ')
    })

    it('gives the problems of fields, rules, the submit list, computed values and tables together', () => {
        const got = problemsOf(
            definitionWith(
                [
                    custom('Bad'),
                    custom('a', { kind: 'computed', expression: { var: 'a' } }),
                    custom('lines', {
                        kind: 'table',
                        columns: [
                            { key: 'id', kind: 'number', label: 'Id' },
                            { key: 'c', kind: 'colour', label: 'C' },
                        ],
                    }),
                    custom('parts', {
                        kind: 'table',
                        columns: [{ key: 'id', kind: 'number', label: 'Id' }],
                    }),
                ],
                {
                    rules: [
                        {
                            key: 'r1',
                            when: [
                                { field: 'ghost', op: 'is_empty' },
                                { field: 'name', op: 'zz' },
                            ],
                            actions: [{ action: 'explode' }, { action: 'show', page: 'nope' }],
                        },
                        { key: 'r1', when: [], actions: [] },
                    ],
                    submit: { required: ['ghost'] },
                }
            )
        )
        expect(Object.keys(got).sort()).toEqual(
            [
                `definition.fields.${at}.key`,
                `definition.fields.${at + 1}.expression`,
                `definition.fields.${at + 2}.columns.1.kind`,
                `definition.fields.${at + 3}.columns.0.key`,
                'definition.rules.0.when.0.field',
                'definition.rules.0.when.1.op',
                'definition.rules.0.actions.0.action',
                'definition.rules.0.actions.1.page',
                'definition.rules.1.key',
                'definition.rules.1.when',
                'definition.rules.1.actions',
                'definition.submit.required.0',
            ].sort()
        )
        expect(got[`definition.fields.${at + 2}.columns.1.kind`]).toContain('Kinds: ')
        expect(got['definition.rules.0.actions.0.action']).toContain(
            'show, hide, require, set_options, set_value'
        )
        expect(got['definition.rules.0.actions.1.page']).toContain('Pages: main')
        expect(got['definition.submit.required.0']).toContain('Fields: ')
    })

    it('names the allowed decimals and select displays', () => {
        const got = problemsOf(
            definitionWith([
                custom('total', { kind: 'computed', expression: 1, decimals: 9 }),
                custom('role', {
                    kind: 'select',
                    display: 'tiles',
                    options: [{ value: 'a', label: 'A' }],
                }),
            ])
        )
        expect(got[`definition.fields.${at}.decimals`]).toContain('Use 0 to 6')
        expect(got[`definition.fields.${at + 1}.display`]).toContain('"tiles"')
        expect(got[`definition.fields.${at + 1}.display`]).toContain('dropdown, radio, checkbox')
    })

    it('limits a description and a label, also of a built-in', () => {
        const raw = definitionWith([
            custom('nick', { description: 'd'.repeat(501) }),
            custom('alias', { label: 'l'.repeat(121) }),
        ])
        raw.fields[0] = { ...builtins()[0], description: 'd'.repeat(501) }
        const got = problemsOf(raw)
        expect(Object.keys(got)).toEqual([
            'definition.fields.0.description',
            `definition.fields.${at}.description`,
            `definition.fields.${at + 1}.label`,
        ])
        expect(got['definition.fields.0.description']).toContain('500')
        expect(got[`definition.fields.${at + 1}.label`]).toContain('120')
    })

    it('takes the label and the text length of a column at their limits', () => {
        const column = (key: string, maxLength: number) => ({
            key,
            kind: 'text',
            label: 'l'.repeat(120),
            maxLength,
        })
        const table = custom('lines', {
            kind: 'table',
            columns: [column('a', 10000), column('b', 1)],
        })
        expect(problemsOf(definitionWith([table]))).toEqual({})
    })

    it('keeps the limits of a file field', () => {
        const file = custom('cv', { kind: 'file', accept: ['application/pdf'], maxSizeMb: 5 })
        const { definition } = definitionProblems(definitionWith([file]), widgetHost)
        expect(definition?.fields.at(-1)).toMatchObject({
            accept: ['application/pdf'],
            maxSizeMb: 5,
        })
    })

    const deep = (levels: number) => {
        let value: unknown = 1
        for (let i = 0; i < levels; i++) value = { add: [value, 1] }
        return value
    }

    it.each([
        ['null', null],
        ['nothing', undefined],
        ['a string', 'form'],
        ['a number', 7],
        ['an array', []],
        ['an empty object', {}],
        ['wrong lists', { version: 1, pages: 'main', fields: {}, rules: 3, defaults: [] }],
        ['null entries', definitionWith([null], { rules: [null], submit: { required: [null] } })],
        [
            'null parts of a rule',
            definitionWith([], { rules: [{ when: [null], actions: [null] }] }),
        ],
        ['a null submit', definitionWith([], { submit: null })],
        [
            'a deep formula',
            definitionWith([custom('t', { kind: 'computed', expression: deep(20_000) })]),
        ],
    ])('gives problems and does not throw for %s', (_name, raw) => {
        const { definition, problems } = definitionProblems(raw, widgetHost)
        expect(definition).toBeNull()
        expect(Object.keys(problems).length).toBeGreaterThan(0)
        for (const key of Object.keys(problems)) expect(key).toMatch(/^definition(\.|$)/)
    })

    const named = (i: number) => `k${i.toString(36)}`
    const each = <T>(length: number, item: (key: string) => T) =>
        Array.from({ length }, (_, index) => item(named(index)))
    const select = (options: unknown) => custom('s', { kind: 'select', options })
    const rule = (key: string, when: unknown[], actions: unknown[]) => ({ key, when, actions })
    const filled = { field: 's', op: 'not_empty' }
    const show = { action: 'show', page: 'main' }
    const withSelect = (rules: unknown[], rest: Record<string, unknown> = {}) =>
        definitionWith([select([{ value: 'v', label: 'V' }])], { rules, ...rest })
    const table = (columns: unknown) => definitionWith([custom('t', { kind: 'table', columns })])

    /** The definition with the most entries that a definition within the size limit can have. */
    function largest(build: (length: number) => unknown) {
        const fits = (length: number) =>
            !isDefinitionTooLarge(JSON.stringify(definitionSchema.parse(build(length))))
        let low = 1
        let high = DEFINITION_MAX_BYTES
        while (low < high) {
            const middle = Math.ceil((low + high) / 2)
            if (fits(middle)) low = middle
            else high = middle - 1
        }
        return build(low)
    }

    it.each([
        [
            'pages',
            (n: number) =>
                definitionWith([], { pages: [main, ...each(n, key => ({ key, title: 'a' }))] }),
        ],
        ['fields', (n: number) => definitionWith(each(n, key => custom(key, { label: 'a' })))],
        ['columns', (n: number) => table(each(n, key => ({ key, label: 'a', kind: 'date' })))],
        [
            'options',
            (n: number) => definitionWith([select(each(n, value => ({ value, label: 'a' })))]),
        ],
        ['rules', (n: number) => withSelect(each(n, key => rule(key, [filled], [show])))],
        ['conditions', (n: number) => withSelect([rule('r', new Array(n).fill(filled), [show])])],
        ['actions', (n: number) => withSelect([rule('r', [filled], new Array(n).fill(show))])],
        [
            'required fields',
            (n: number) => withSelect([], { submit: { required: new Array(n).fill('s') } }),
        ],
    ])('takes the most %s that fit into a definition', (_kind, build) => {
        expect(problemsOf(largest(build))).toEqual({})
    })

    it.each([
        ['pages', 'definition.pages', { ...definitionWith(), pages: new Array(2000).fill(0) }],
        ['fields', 'definition.fields', definitionWith(new Array(2000).fill(0))],
        ['columns', `definition.fields.${at}.columns`, table(new Array(2000).fill(0))],
        [
            'options',
            `definition.fields.${at + 1}.options`,
            definitionWith([
                select(new Array(1000).fill(0)),
                custom('u', { kind: 'select', options: new Array(1000).fill(0) }),
            ]),
        ],
        ['rules', 'definition.rules', definitionWith([], { rules: new Array(2000).fill(0) })],
        [
            'conditions',
            'definition.rules.0.when',
            definitionWith([], { rules: [rule('r', new Array(2000).fill(0), [])] }),
        ],
        [
            'actions',
            'definition.rules.0.actions',
            definitionWith([], { rules: [rule('r', [], new Array(2000).fill(0))] }),
        ],
    ])('refuses too many %s before it reads them', (kind, path, raw) => {
        expect(problemsOf(raw)).toEqual({
            [path]: expect.stringContaining(`too many ${kind}`),
        })
    })

    const wrong = new Array(30).fill(0)

    it.each([
        [
            'a formula',
            `definition.fields.${at}.expression`,
            definitionWith([
                custom('t', { kind: 'computed', expression: { add: wrong.map(String) } }),
            ]),
        ],
        [
            'the file types',
            `definition.fields.${at}.accept`,
            definitionWith([custom('f', { kind: 'file', accept: wrong })]),
        ],
        ['a default list', 'definition.defaults.s', withSelect([], { defaults: { s: wrong } })],
        [
            'the values of a condition',
            'definition.rules.0.when.0.value',
            withSelect([rule('r', [{ ...filled, value: wrong }], [show])]),
        ],
        [
            'the required keys',
            'definition.submit.required',
            withSelect([], { submit: { required: wrong } }),
        ],
    ])('gives one problem for many wrong entries in %s', (_name, path, raw) => {
        expect(problemsOf(raw)).toEqual({ [path]: expect.stringContaining('too many wrong') })
    })

    it('refuses more defaults than a definition can have fields', () => {
        const defaults = Object.fromEntries(each(400, key => [key, 0]))
        expect(problemsOf(withSelect([], { defaults }))).toEqual({
            'definition.defaults': expect.stringContaining('too many defaults'),
        })
    })

    it('takes a formula with every operation', () => {
        const table = custom('t', {
            kind: 'table',
            columns: [{ key: 'c', label: 'C', kind: 'number' }],
        })
        const rows = { var: 't' }
        const parts = [
            { sub: [1, { var: 'n' }] },
            { mul: [1, 2] },
            { div: [1, 2] },
            { round: [1, 2] },
            { min: [1] },
            { max: [1] },
            { sumOf: [rows, 'c'] },
            { count: [rows] },
        ]
        const expression = { add: Array.from({ length: 30 }, (_, i) => parts[i % parts.length]) }
        const raw = definitionWith([
            table,
            custom('n', { kind: 'number' }),
            custom('total', { kind: 'computed', expression }),
        ])
        expect(problemsOf(raw)).toEqual({})
    })

    const many = <T>(item: (index: number) => T) =>
        Array.from({ length: 200_000 }, (_, index) => item(index))
    const hole = () => new Array(1)
    const computedOf = (expression: unknown) =>
        definitionWith([custom('t', { kind: 'computed', expression })])

    it.each([
        ['200,000 bad references', computedOf({ add: many(() => ({ var: 'ghost' })) })],
        ['200,000 different references', computedOf({ add: many(i => ({ var: `g${i}` })) })],
        ['200,000 bad fields', { version: 1, pages: [main], fields: many(() => null) }],
        ['200,000 bad columns', table(many(() => null))],
        ['200,000 equal columns', table(many(() => ({ key: 'c', kind: 'number', label: 'C' })))],
        ['200,000 bad conditions', definitionWith([], { rules: [{ when: many(() => null) }] })],
        ['200,000 bad submit keys', definitionWith([], { submit: { required: many(() => 'g') } })],
        ['a hole in the fields', { ...definitionWith(), fields: hole() }],
        ['a hole in the pages', { ...definitionWith(), pages: hole() }],
        ['a hole in the rules', definitionWith([], { rules: hole() })],
        [
            'a hole in the conditions and actions',
            definitionWith([], { rules: [{ key: 'r', when: hole(), actions: hole() }] }),
        ],
        ['a hole in the columns', table(hole())],
        [
            'a hole in the options',
            definitionWith([custom('s', { kind: 'select', options: hole() })]),
        ],
        ['a hole in the submit list', definitionWith([], { submit: { required: hole() } })],
    ])('gives a short list of problems for %s', (_name, raw) => {
        const { definition, problems } = definitionProblems(raw, widgetHost)
        expect(definition).toBeNull()
        expect(Object.keys(problems).length).toBeGreaterThan(0)
        expect(JSON.stringify(problems).length).toBeLessThan(20_000)
    })

    it.each([
        ['200,000 bad references', computedOf({ add: many(() => ({ var: 'ghost' })) })],
        ['a hole in the fields', { ...definitionWith(), fields: hole() }],
        ['a hole in the columns', table(hole())],
        ['a hole in the submit list', definitionWith([], { submit: { required: hole() } })],
    ])('refuses with the schema, and does not throw, for %s', (_name, raw) => {
        expect(definitionSchema.safeParse(raw).success).toBe(false)
    })

    it('gives problems and does not throw for a number that JSON cannot write', () => {
        const got = problemsOf({ ...definitionWith(), version: 1n, rules: [{ key: 2n }] })
        expect(got['definition.version']).toContain('1n')
    })

    it('lists 20 problems of one kind, and counts the others', () => {
        const got = problemsOf(
            definitionWith([], { submit: { required: Array.from({ length: 50 }, () => 'ghost') } })
        )
        expect(Object.keys(got).filter(k => k.startsWith('definition.submit'))).toHaveLength(20)
        expect(got.definition).toBe('30 more problems are not listed')
    })

    it('counts the messages at one path that it does not list', () => {
        const got = problemsOf(
            definitionWith([
                custom('total', {
                    kind: 'computed',
                    expression: { add: Array.from({ length: 25 }, (_, i) => ({ var: `g${i}` })) },
                }),
            ])
        )
        const message = got[`definition.fields.${at}.expression`] ?? ''
        expect(message.match(/unknown field/g)).toHaveLength(20)
        expect(message).toMatch(/; and 5 more$/)
    })

    it('cuts a long value and a long list of names', () => {
        const fields = Array.from({ length: 100 }, (_, i) => custom(`f${i}`))
        const got = problemsOf(
            definitionWith([...fields, custom('x'.repeat(10_000))], {
                submit: { required: ['ghost'] },
            })
        )
        const key = got[`definition.fields.${at + 100}.key`] ?? ''
        expect(key.length).toBeLessThan(200)
        expect(got['definition.submit.required.0']).toMatch(/and \d+ more$/)
        expect(got['definition.submit.required.0']?.length).toBeLessThan(300)
    })

    it('says that a missing value is missing', () => {
        const got = problemsOf({
            pages: [main],
            fields: [...builtins(), { key: 'a', page: 'main' }],
            rules: [{ key: 'r', when: [{ op: 'is_empty' }], actions: [{}] }],
        })
        for (const path of [
            'definition.version',
            `definition.fields.${at}.kind`,
            'definition.rules.0.when.0.field',
            'definition.rules.0.actions.0.action',
        ]) {
            expect(got[path]).toContain('is missing')
            expect(got[path]).not.toContain('undefined')
        }
        expect(problemsOf(definitionWith([custom('a', { label: undefined })]))).toEqual({
            [`definition.fields.${at}.label`]: 'is missing',
        })
    })

    it('refuses null where a list with a default goes', () => {
        const got = problemsOf(definitionWith([], { submit: { required: null } }))
        expect(Object.keys(got)).toEqual(['definition.submit.required'])
    })

    it.each(['show', 'hide'])('names the wrong target of %s', action => {
        const of = (target: Record<string, unknown>) =>
            problemsOf(definitionWith([], ruleWith(nameEmpty, { action, ...target })))
        const path = 'definition.rules.0.actions.0'
        const field = of({ field: 'Bad' })
        expect(Object.keys(field)).toEqual([`${path}.field`])
        expect(field[`${path}.field`]).toContain('"Bad"')
        expect(field[`${path}.field`]).toContain('Fields: ')
        expect(field[`${path}.field`]).toContain('due')
        const page = of({ page: 7 })
        expect(Object.keys(page)).toEqual([`${path}.page`])
        expect(page[`${path}.page`]).toContain('Pages: main')
        for (const target of [{}, { field: 'name', page: 'main' }])
            expect(of(target)[path]).toContain('one field or one page')
    })

    it('lists the columns for an unknown column', () => {
        const columns = [
            { key: 'qty', kind: 'number', label: 'Q' },
            {
                key: 'twice',
                kind: 'computed',
                label: 'T',
                expression: { mul: [{ var: 'qtx' }, 2] },
            },
        ]
        const got = problemsOf(
            definitionWith([
                custom('lines', { kind: 'table', columns }),
                custom('sum', {
                    kind: 'computed',
                    expression: { sumOf: [{ var: 'lines' }, 'qtz'] },
                }),
            ])
        )
        expect(got[`definition.fields.${at}.columns.1.expression`]).toContain('Columns: qty, twice')
        expect(got[`definition.fields.${at + 1}.expression`]).toContain('Columns: qty, twice')
    })
})
