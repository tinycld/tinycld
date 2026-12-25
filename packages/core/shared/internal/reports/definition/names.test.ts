import { zooSources } from '@tinycld/core/shared/internal/reports/testing/zoo'
import { describe, expect, test } from 'vitest'
import { loadSpec, type ShippedReports } from './load'
import type { SourceMap } from './sources'

// A definition gives its parts names, and an object of JavaScript already has parts with some of these names.

const problemsOf = (input: unknown, sources: SourceMap = zooSources, shipped?: ShippedReports) => {
    const loaded = loadSpec(input, sources, shipped)
    return 'refusal' in loaded ? loaded.refusal.problems : {}
}

const definition = (id: string) => ({
    version: 4,
    source: 'zoo.animals',
    params: [
        {
            id,
            type: 'choice',
            optionsFrom: {
                source: 'zoo.animals',
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
            },
        },
    ],
    columns: [
        { id: 'species', path: [{ field: 'species' }] },
        {
            id,
            path: [{ field: 'weight' }],
            aggregate: 'sum',
            drill: { report: 'zoo.target', levels: { [id]: { [id]: { param: id } } } },
        },
        { id: 'twice', formula: { op: 'add', args: [{ col: id }, { col: id }] } },
    ],
    groups: [
        {
            id,
            col: 'species',
            opening: { label: 'Open', cells: { twice: { value: 1 } } },
        },
    ],
    layout: [
        { section: 's', title: 'S', key: 'cat' },
        { row: id, label: 'R', cells: { twice: { value: 1 } } },
        { row: 'last', label: 'L', formula: { subtotal: id } },
    ],
    display: { columns: { [id]: { flexGrow: 1 } } },
})

const shipped: ShippedReports = new Map([['zoo.target', [{ id: 'plain', type: 'choice' }]]])

describe.each(['plain', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'])('%s', id => {
    test('is a name of a param, a column, a group and a row', () => {
        const reports = new Map([['zoo.target', [{ id, type: 'choice' as const }]]])
        expect(problemsOf(definition(id), zooSources, reports)).toEqual({})
    })

    test('is a name of a source, a field and a link', () => {
        const field = { key: id, label: 'Field', type: 'text' } as const
        const link = { key: `${id}2`, label: 'Link', target: id, cardinality: 'toOne' } as const
        const source = { key: id, label: 'Source', fields: [field], links: [link] }
        const columns = [
            { id: 'a', path: [{ field: id }] },
            { id: 'b', path: [{ link: `${id}2` }, { field: id }] },
        ]
        const sources: SourceMap = new Map([[id, { ...source, aliases: {} }]])
        expect(problemsOf({ version: 4, source: id, columns }, sources)).toEqual({})
    })

    test('is not a source, a field, a link, a param or a report that exists', () => {
        const valid = definition('plain')
        const codes = (parts: object) =>
            Object.values(problemsOf({ ...valid, ...parts }, zooSources, shipped)).map(
                ({ code }) => code
            )
        const path = (step: object) => [{ id: 'x', path: [step] }]
        const none = { groups: [], layout: [], params: [], display: {} }
        expect(codes({ source: id })).toEqual(['unknown_source'])
        expect(codes({ ...none, columns: path({ field: id }) })).toEqual(['unknown_field'])
        expect(codes({ ...none, columns: path({ link: id }) })).toEqual(['unknown_link'])
        // The group by this path looks for the source of its record before the names are checked
        const groups = [{ id: 'g', col: 'x' }]
        expect(codes({ ...none, groups, columns: path({ link: id }) })).toEqual(['unknown_link'])
        const filter = { op: 'isEmpty', args: [{ param: id }] }
        expect(codes({ filter })).toEqual(id === 'plain' ? [] : ['unknown_param'])
    })
})

test('__proto__ is refused as an id, and as the name of a part', () => {
    const valid = {
        version: 4,
        source: 'zoo.animals',
        columns: [{ id: 'x', path: [{ field: 'name' }] }],
    }
    const id = '__proto__'
    expect(Object.keys(problemsOf({ ...valid, columns: [{ ...valid.columns[0], id }] }))).toEqual([
        'columns.0.id',
    ])
    expect(
        Object.keys(problemsOf({ ...valid, params: [{ id, type: 'date' }], groups: [] }))
    ).toEqual(['params.0.id'])
    expect(Object.keys(problemsOf({ ...valid, groups: [{ id, col: 'x' }] }))).toEqual([
        'groups.0.id',
    ])
    const layout = [{ row: id, label: 'R', formula: { value: 1 } }]
    expect(Object.keys(problemsOf({ ...valid, groups: [{ id: 'g', col: 'x' }], layout }))).toEqual([
        'layout.0',
    ])
    expect(Object.keys(problemsOf({ ...valid, source: id }))).toEqual(['source'])
    const cells = JSON.parse('{"__proto__": {"value": 1}}')
    const groups = [{ id: 'g', col: 'x', opening: { label: 'Open', cells } }]
    expect(Object.keys(problemsOf({ ...valid, groups }))).toEqual([
        'groups.0.opening.cells.__proto__',
    ])
})
