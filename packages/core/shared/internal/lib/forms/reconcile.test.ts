import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { type FormHostDef, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { describe, expect, it } from 'vitest'
import { definitionProblems } from './check-definition'
import { reconcileDefinition } from './reconcile'

const text = (key: string, extra: Record<string, unknown> = {}) => ({
    key,
    label: key,
    kind: 'text',
    storage: 'column',
    ...extra,
})

function hostOf(builtin: unknown[], layout?: unknown): FormHostDef {
    return hostDefSchema.parse({
        key: 'gizmos:widget',
        label: 'Widget',
        collection: 'gizmos/widgets',
        formColumn: 'form',
        fieldsColumn: 'fields',
        columns: ['form', 'fields'],
        builtin,
        layout,
    })
}

const ref = (key: string, extra: Record<string, unknown> = {}) => ({
    key,
    kind: 'builtin',
    page: 'main',
    label: key,
    ...extra,
})

function definitionOf(extra: Record<string, unknown>): FormDefinition {
    return definitionSchema.parse({
        version: 1,
        pages: [
            { key: 'main', title: 'Main' },
            { key: 'more', title: 'More' },
        ],
        ...extra,
    })
}

const rule = (key: string, field: string, op: string, actions: unknown[], value?: unknown) => ({
    key,
    when: [{ field, op, value }],
    actions,
})
const hide = (field: string) => ({ action: 'hide', field })

/** A package added `priority` and removed `notes`; a rule and a submit list named `notes`. */
const host = hostOf([text('name', { required: true }), text('priority')])
const stored = definitionOf({
    fields: [
        ref('name', { label: 'Title', width: 'half', description: 'Short.', required: true }),
        ref('notes'),
        { key: 'custom_a', kind: 'text', page: 'main', label: 'A' },
    ],
    rules: [rule('r1', 'notes', 'is_empty', [hide('custom_a')])],
    submit: { required: ['notes'] },
})

describe('reconcileDefinition', () => {
    it('adds a built-in of the host and removes one that the host no longer has', () => {
        const next = reconcileDefinition(stored, host)
        expect(next.fields.map(f => f.key)).toEqual(['name', 'custom_a', 'priority'])
        expect(next.rules).toEqual([])
        expect(next.submit.required).toEqual([])
        expect(definitionProblems(next, host).problems).toEqual({})
    })

    it('returns the same object when nothing changes', () => {
        const next = reconcileDefinition(stored, host)
        expect(reconcileDefinition(next, host)).toBe(next)
    })

    it('does not change its input', () => {
        const copy = structuredClone(stored)
        reconcileDefinition(stored, host)
        expect(stored).toEqual(copy)
    })

    it('keeps the label, width and help text of a built-in that the host kept', () => {
        expect(reconcileDefinition(stored, host).fields[0]).toEqual(stored.fields[0])
    })

    it('drops only the actions, defaults and submit entries that name a removed built-in', () => {
        const definition = definitionOf({
            fields: [ref('name'), ref('priority'), ref('notes')],
            rules: [
                rule('reads', 'notes', 'is_empty', [hide('priority')]),
                rule('targets_both', 'name', 'is_empty', [hide('notes'), hide('priority')]),
                rule('targets_gone', 'name', 'is_empty', [hide('notes')]),
                rule('page', 'name', 'is_empty', [{ action: 'hide', page: 'more' }]),
            ],
            defaults: { notes: 'x', priority: 'y' },
            submit: { required: ['notes', 'priority'] },
        })
        const next = reconcileDefinition(definition, host)
        expect(next.rules.map(r => [r.key, r.actions.length])).toEqual([
            ['targets_both', 1],
            ['page', 1],
        ])
        expect(next.rules[0]?.actions).toEqual([{ action: 'hide', field: 'priority' }])
        expect(next.defaults).toEqual({ priority: 'y' })
        expect(next.submit.required).toEqual(['priority'])
    })

    it('drops a whole rule with an operator that the new kind of a built-in does not have', () => {
        const custom = hostOf([text('name', { kind: 'custom', component: 'NameField' })])
        const definition = definitionOf({
            fields: [ref('name'), { key: 'custom_a', kind: 'text', page: 'main', label: 'A' }],
            rules: [
                rule('contains', 'name', 'contains', [hide('custom_a')], 'x'),
                rule('empty', 'name', 'is_empty', [hide('custom_a')]),
            ],
        })
        const next = reconcileDefinition(definition, custom)
        expect(next.rules.map(r => r.key)).toEqual(['empty'])
        expect(definitionProblems(next, custom).problems).toEqual({})
    })

    it('drops a rule when one of its conditions has a stale operator', () => {
        const custom = hostOf([text('name', { kind: 'custom', component: 'NameField' })])
        const definition = definitionOf({
            fields: [ref('name')],
            rules: [
                {
                    key: 'two',
                    when: [
                        { field: 'name', op: 'is_empty' },
                        { field: 'name', op: 'eq', value: 'x' },
                    ],
                    actions: [hide('name')],
                },
            ],
        })
        expect(reconcileDefinition(definition, custom).rules).toEqual([])
    })

    it('removes each custom formula that reads what is gone, also through another formula', () => {
        const table = (key: string, columns: unknown[]) => ({
            key,
            kind: 'table',
            page: 'main',
            label: key,
            columns,
        })
        const computed = (key: string, expression: unknown) => ({
            key,
            kind: 'computed',
            page: 'main',
            label: key,
            expression,
        })
        const column = (key: string, expression?: unknown) =>
            expression === undefined
                ? { key, kind: 'number', label: key }
                : { key, kind: 'computed', label: key, expression }
        // A column reads only its siblings, so a column that reads a gone built-in is from a stored form that was wrong
        const partly = definitionOf({
            fields: [ref('name'), table('lines', [column('qty')])],
        })
        const lines = table('lines', [column('qty'), column('net', { var: 'notes' })])
        const stale = table('stale', [column('a', { var: 'notes' }), column('b', { var: 'a' })])
        const before = {
            ...partly,
            fields: [
                ...partly.fields.slice(0, 1),
                ref('notes'),
                lines,
                stale,
                computed('direct', { mul: [{ var: 'notes' }, 2] }),
                computed('through', { add: [{ var: 'direct' }, 1] }),
                computed('twice', { var: 'through' }),
                computed('of_table', { count: [{ var: 'stale' }] }),
                computed('of_column', { sumOf: [{ var: 'lines' }, 'net'] }),
                computed('kept', { sumOf: [{ var: 'lines' }, 'qty'] }),
            ],
            rules: [
                rule('reads', 'twice', 'is_empty', [hide('name')]),
                rule('targets', 'kept', 'is_empty', [hide('through'), hide('kept')]),
            ],
            defaults: { through: 1, kept: 2 },
            submit: { required: ['direct', 'kept'] },
        } as unknown as FormDefinition
        const copy = structuredClone(before)
        const onlyName = hostOf([text('name')])

        const next = reconcileDefinition(before, onlyName)

        expect(next.fields.map(f => f.key)).toEqual(['name', 'lines', 'kept'])
        expect(next.fields[1]).toMatchObject({ columns: [{ key: 'qty' }] })
        expect(next.rules.map(r => [r.key, r.actions.length])).toEqual([['targets', 1]])
        expect(next.defaults).toEqual({ kept: 2 })
        expect(next.submit.required).toEqual(['kept'])
        expect(definitionSchema.safeParse(next).success).toBe(true)
        expect(definitionProblems(next, onlyName).problems).toEqual({})
        expect(reconcileDefinition(next, onlyName)).toBe(next)
        expect(before).toEqual(copy)
    })

    it('adds a new built-in with the key of a formula that the same call removes', () => {
        const definition = definitionOf({ fields: [ref('name'), ref('notes')] })
        const before = {
            ...definition,
            fields: [
                ...definition.fields,
                {
                    key: 'total',
                    kind: 'computed',
                    page: 'main',
                    label: 'T',
                    expression: { var: 'notes' },
                },
            ],
        } as FormDefinition
        const withTotal = hostOf([text('name'), text('total')])

        const next = reconcileDefinition(before, withTotal)

        expect(next.fields.map(f => [f.key, f.kind])).toEqual([
            ['name', 'builtin'],
            ['total', 'builtin'],
        ])
        expect(definitionProblems(next, withTotal).problems).toEqual({})
        expect(reconcileDefinition(next, withTotal)).toBe(next)
    })

    it('keeps a formula that reads a name that was never a field, so the check can name it', () => {
        const definition = definitionOf({ fields: [ref('name')] })
        const typo = {
            ...definition,
            fields: [
                ...definition.fields,
                {
                    key: 'total',
                    kind: 'computed',
                    page: 'main',
                    label: 'T',
                    expression: { var: 'nmae' },
                },
            ],
        } as FormDefinition
        expect(reconcileDefinition(typo, hostOf([text('name')]))).toBe(typo)
    })

    it('adds a built-in on the first page, full width, with the help text and narrow width of the layout', () => {
        const laidOut = hostOf([text('name'), text('owner', { required: true }), text('due')], {
            pages: [
                { key: 'x', title: 'X' },
                { key: 'y', title: 'Y' },
            ],
            fields: {
                owner: { page: 'y', width: 'half', narrowWidth: 'third', description: 'Who.' },
            },
        })
        const next = reconcileDefinition(definitionOf({ fields: [ref('name')] }), laidOut)
        expect(next.fields.slice(1)).toEqual([
            {
                key: 'owner',
                kind: 'builtin',
                page: 'main',
                label: 'owner',
                description: 'Who.',
                width: 'full',
                narrowWidth: 'third',
                required: true,
                hidden: false,
            },
            {
                key: 'due',
                kind: 'builtin',
                page: 'main',
                label: 'due',
                width: 'full',
                required: false,
                hidden: false,
            },
        ])
        expect(Object.keys(next.fields[2] ?? {})).not.toContain('description')
        expect(Object.keys(next.fields[2] ?? {})).not.toContain('narrowWidth')
    })
})
