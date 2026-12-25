import { expect, test } from 'vitest'
import { zooSources } from '../testing/zoo'
import { type Alias, replaceAliases } from './aliases'
import { readForm } from './form'
import { readLookups } from './lookups'
import { Problems } from './problems'
import type { SourceMap } from './sources'

/** The definition after the names are replaced. These definitions need not pass the later checks. */
function replaced(input: object, sources: SourceMap = zooSources) {
    const form = readForm({ version: 4, ...input })
    if ('refusal' in form) throw new Error(JSON.stringify(form.refusal))
    const problems = new Problems()
    const aliased = replaceAliases(form.spec, sources, readLookups(form.spec, problems))
    expect(problems.refusal()).toBeNull()
    return { spec: form.spec, aliased }
}

const mass = { path: [{ field: 'mass' }] }
const animalMass = { path: [{ link: 'animal' }, { field: 'mass' }] }
const above = (arg: object, value: number) => ({ op: 'gt', args: [arg, { value }] })
const lookup = { op: 'lookup', source: 'zoo.animals', where: above(mass, 1), value: mass }
const animal = { id: 'animal', path: [{ link: 'animal' }] }

test.each<[string, number, object]>([
    [
        'the columns, and an exists in the filter',
        3,
        {
            columns: [
                { id: 'w', ...animalMass, aggregate: 'sum' },
                { id: 'f', formula: { op: 'mul', args: [animalMass, { value: 2 }] } },
            ],
            filter: {
                op: 'exists',
                link: [{ link: 'animal' }, { link: 'site' }, { link: 'animals' }],
                where: above(mass, 10),
            },
        },
    ],
    [
        'a lookup, the parts of the groups, a sort, a label of a detail row and a layout',
        12,
        {
            columns: [
                animal,
                {
                    id: 'again',
                    formula: {
                        op: 'if',
                        args: [{ value: true }, { col: 'animal' }, { col: 'animal' }],
                    },
                },
                { id: 'heavy', formula: lookup },
            ],
            groups: [
                {
                    id: 'g1',
                    col: 'animal',
                    label: { record: 'g1', ...mass },
                    having: above({ op: 'sum', args: [animalMass] }, 0),
                    fill: { where: above(mass, 1) },
                },
                { id: 'g2', col: 'again', fill: { where: above(mass, 2) } },
            ],
            sort: [{ formula: animalMass }],
            detail: { label: animalMass },
            layout: [{ row: 'r', label: 'R', formula: lookup, cells: { heavy: lookup } }],
            header: [{ text: '{value}', value: { value: 1 } }],
        },
    ],
    [
        'the row outside a lookup, a rollup, and the row before a group',
        5,
        {
            columns: [
                animal,
                {
                    id: 'heavier',
                    formula: {
                        ...lookup,
                        where: {
                            op: 'gt',
                            args: [mass, { outer: [{ link: 'animal' }, { field: 'mass' }] }],
                        },
                    },
                },
                {
                    id: 'weight',
                    formula: { value: null },
                    rollup: { op: 'max', args: [animalMass] },
                },
            ],
            groups: [
                {
                    id: 'g',
                    col: 'animal',
                    opening: { label: 'Before', cells: { weight: { record: 'g', ...mass } } },
                },
            ],
        },
    ],
])('replaces the old name in %s', (_name, count, parts) => {
    const input = { source: 'zoo.feedings', ...parts }
    const { spec, aliased } = replaced(input)
    const wanted = JSON.parse(JSON.stringify(input).replaceAll('"mass"', '"weight"'))
    expect(spec).toEqual({ version: 4, ...wanted })
    const alias: Alias = { source: 'zoo.animals', from: 'mass', to: 'weight' }
    expect(aliased).toEqual(Array.from({ length: count }, () => alias))
})

test('finds the records of a group behind a link with an old name', () => {
    const tours = {
        key: 'zoo.tours',
        label: 'Tours',
        fields: [],
        links: [
            {
                key: 'beast',
                label: 'Beast',
                target: 'zoo.animals',
                cardinality: 'toOne',
                field: 'beast',
            } as const,
        ],
        aliases: { pet: 'beast' },
    }
    const { spec, aliased } = replaced(
        {
            source: 'zoo.tours',
            columns: [
                { id: 'b', formula: { op: 'coalesce', args: [{ path: [{ link: 'pet' }] }] } },
            ],
            groups: [{ id: 'g', col: 'b', fill: { where: above(mass, 1) } }],
        },
        new Map([...zooSources, [tours.key, tours]])
    )
    expect(spec.columns[0]?.formula?.args).toEqual([{ path: [{ link: 'beast' }] }])
    expect(spec.groups?.[0]?.fill?.where).toEqual(above({ path: [{ field: 'weight' }] }, 1))
    expect(aliased).toHaveLength(2)
})

test('keeps a name that it cannot follow', () => {
    const columns = [{ id: 'a', path: [{ link: 'gone' }, { field: 'mass' }] }]
    for (const source of ['zoo.feedings', 'zoo.nope']) {
        const { spec, aliased } = replaced({ source, columns })
        expect(spec.columns).toEqual(columns)
        expect(aliased).toEqual([])
    }
})
