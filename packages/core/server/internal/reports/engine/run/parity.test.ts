import { DatabaseSync } from 'node:sqlite'
import {
    type Farm,
    fillFarm,
    growFarm,
    loadFarm,
    type Random,
    randomOf,
    runFarm,
    seenOf,
    WORDS,
} from '@tinycld/core/server/internal/reports/engine/testing/farm'
import { expect, test } from 'vitest'

// A report has the rows that its reader sees, and no others: random filters, with the wanted rows computed in JavaScript.

type Value = string | number | null
type Row = Record<string, Value>
interface Filter {
    node: object
    test: (row: Row) => boolean
}

/** A blank value is not before or after another one. */
const compare: Record<string, (a: Value, b: Value) => boolean> = {
    eq: (a, b) => a === b,
    ne: (a, b) => a !== b,
    gt: (a, b) => a !== null && b !== null && a > b,
    lt: (a, b) => a !== null && b !== null && a < b,
    gte: (a, b) => a !== null && b !== null && a >= b,
    lte: (a, b) => a !== null && b !== null && a <= b,
}

/** The fields with the links to them. A linked record that the reader cannot see is blank. */
const FIELDS: Record<string, { source: string; numbers: string[]; texts: string[] }> = {
    meals: {
        source: 'zoo.meals',
        numbers: ['grams', 'animal.weight'],
        texts: ['kind', 'animal.species', 'animal.shed.name'],
    },
    animals: {
        source: 'zoo.animals',
        numbers: ['weight'],
        texts: ['name', 'species', 'shed.name'],
    },
    sheds: { source: 'zoo.sheds', numbers: [], texts: ['name'] },
}

const pathOf = (name: string) =>
    name.split('.').map((key, i, all) => (i < all.length - 1 ? { link: key } : { field: key }))

const blank = (value: Value | undefined): Value => value ?? null

/** The rows that the reader sees, each with the value of all fields. */
function rowsOf(seen: Farm, name: string): Map<string, Row> {
    const sheds = new Map(seen.sheds.map(one => [one.id, one]))
    const animals = new Map(seen.animals.map(one => [one.id, one]))
    const ofAnimal = (id: string | null) => {
        const animal = animals.get(id ?? '')
        return {
            name: blank(animal?.name),
            species: blank(animal?.species),
            weight: blank(animal?.weight),
            'shed.name': blank(sheds.get(animal?.shed ?? '')?.name),
        }
    }
    if (name === 'sheds') return new Map(seen.sheds.map(one => [one.id, { name: blank(one.name) }]))
    if (name === 'animals') return new Map(seen.animals.map(({ id }) => [id, ofAnimal(id)]))
    return new Map(
        seen.meals.map(({ id, animal, grams, kind }) => {
            const linked = Object.entries(ofAnimal(animal)).map(([key, value]) => [
                `animal.${key}`,
                value,
            ])
            return [id, { grams, kind: blank(kind), ...Object.fromEntries(linked) }]
        })
    )
}

function filterOf(random: Random, name: string, depth: number): Filter {
    const { numbers = [], texts = [] } = FIELDS[name] ?? {}
    const { below, chance, pick } = random
    if (depth > 0 && chance(0.4)) {
        const a = filterOf(random, name, depth - 1)
        const b = filterOf(random, name, depth - 1)
        const op = pick(['and', 'or', 'not'])
        if (op === 'not') return { node: { op, args: [a.node] }, test: row => !a.test(row) }
        const node = { op, args: [a.node, b.node] }
        if (op === 'and') return { node, test: row => a.test(row) && b.test(row) }
        return { node, test: row => a.test(row) || b.test(row) }
    }
    const field = [...numbers, ...texts][below(numbers.length + texts.length)] ?? 'name'
    const isNumber = numbers.includes(field)
    const op = isNumber ? pick(['eq', 'ne', 'gt', 'lt', 'gte', 'lte']) : pick(['eq', 'ne'])
    const value = isNumber ? below(900) : pick(WORDS)
    return {
        node: { op, args: [{ path: pathOf(field) }, { value }] },
        test: row => compare[op]?.(row[field] ?? null, value) ?? false,
    }
}

const farm = growFarm(randomOf(1))
const db = fillFarm(new DatabaseSync(':memory:'), farm)
const readers = [2, 3, 4].map(seed => ({ db, seen: seenOf(farm, randomOf(seed)) }))

test.each(Array.from({ length: 200 }, (_, seed) => seed))('filter %i', async seed => {
    const random = randomOf(1000 + seed)
    const reader = readers[seed % readers.length]
    if (!reader) throw new Error('there is no reader')
    const name = random.pick(['meals', 'meals', 'animals', 'sheds'])
    const { source = '', numbers = [], texts = [] } = FIELDS[name] ?? {}
    const filter = filterOf(random, name, 3)
    const fields = [...numbers, ...texts]
    const columns = [
        { id: 'id', path: pathOf('id') },
        ...fields.map((field, i) => ({ id: `c${i}`, path: pathOf(field) })),
    ]
    const spec = loadFarm({ source, columns, filter: filter.node, noTotal: true })
    const { rows } = await runFarm(reader, spec, { options: { limit: 200 } })
    const found = Object.fromEntries(
        rows.map(({ cells }) => [cells.id, fields.map((_, i) => cells[`c${i}`])])
    )
    const wanted = [...rowsOf(reader.seen, name)].filter(([, row]) => filter.test(row))
    expect(found).toEqual(
        Object.fromEntries(wanted.map(([id, row]) => [id, fields.map(field => row[field] ?? null)]))
    )
})
