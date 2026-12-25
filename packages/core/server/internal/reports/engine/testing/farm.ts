import {
    type RunInput,
    type RunOptions,
    runReport,
} from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type NodeDatabase,
    nodeRead,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'

// Random rows with a fixed seed, and readers who see a part of them. A test computes the wanted answer from the rows here.

/** Numbers from 0 to 1, the same ones for each run of a seed. */
export function randomOf(seed: number) {
    let state = seed
    const next = () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const below = (count: number) => Math.floor(next() * count)
    const pick = <T>(list: readonly [T, ...T[]]): T => list[below(list.length)] ?? list[0]
    return { below, pick, chance: (part: number) => next() < part }
}
export type Random = ReturnType<typeof randomOf>

type Text = string | null

export interface Farm {
    sheds: { id: string; name: Text }[]
    animals: {
        id: string
        name: Text
        species: Text
        weight: number | null
        shed: Text
        price: number | null
        currency: Text
    }[]
    meals: {
        id: string
        animal: Text
        kind: Text
        day: Text
        grams: number | null
        cost: number | null
        currency: Text
        /** The instant half an hour before the end of the day in UTC. */
        at: number | null
    }[]
}

export const WORDS = ['hay', 'fish', 'meat', 'fruit', 'seeds'] as const

const times = <T>(count: number, one: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => one(i))
const two = (n: number) => String(n).padStart(2, '0')

export function growFarm({ below, pick, chance }: Random): Farm {
    // An empty text is a blank value too
    const word = () => (chance(0.1) ? pick([null, '']) : pick(WORDS))
    const linkTo = (rows: readonly { id: string }[]) =>
        chance(0.1) ? null : (rows[below(rows.length)]?.id ?? null)
    const number = (most: number) => (chance(0.1) ? null : below(most))
    const day = () => `${2025 + below(2)}-${two(1 + below(6))}-${two(1 + below(28))}`
    const amount = () => ({
        amount: chance(0.1) ? null : below(9000) - 2000,
        currency: pick(['USD', 'USD', 'USD', 'EUR', null]),
    })
    const sheds = times(5, i => ({ id: `s${i}`, name: word() }))
    const animals = times(20, i => {
        const { amount: price, currency } = amount()
        return {
            id: `a${i}`,
            name: word(),
            species: word(),
            weight: number(400),
            shed: linkTo(sheds),
            price,
            currency,
        }
    })
    const meals = times(150, i => {
        const { amount: cost, currency } = amount()
        const animal = linkTo(animals)
        const kind = word()
        const on = chance(0.1) ? null : day()
        const at = on === null ? null : Date.parse(`${on}T23:30:00Z`)
        return { id: `m${i}`, animal, kind, day: on, grams: number(900), cost, currency, at }
    })
    return { sheds, animals, meals }
}

/** What one reader sees. */
export function seenOf(farm: Farm, { chance }: Random): Farm {
    const isSeen = () => chance(0.7)
    return {
        sheds: farm.sheds.filter(isSeen),
        animals: farm.animals.filter(isSeen),
        meals: farm.meals.filter(isSeen),
    }
}

interface FarmDatabase extends NodeDatabase {
    exec(text: string): void
    prepare(
        text: string
    ): ReturnType<NodeDatabase['prepare']> & { run(...values: unknown[]): unknown }
}

/** A new database gets the tables with the rows. */
export function fillFarm(db: FarmDatabase, farm: Farm) {
    db.exec(`
        CREATE TABLE zoo_sheds (id TEXT PRIMARY KEY, name TEXT) STRICT;
        CREATE TABLE zoo_animals (
            id TEXT PRIMARY KEY, name TEXT, species TEXT, weight INTEGER, shed TEXT, price INTEGER, currency TEXT
        ) STRICT;
        CREATE TABLE zoo_meals (
            id TEXT PRIMARY KEY, animal TEXT, kind TEXT, day TEXT, grams INTEGER, cost INTEGER, currency TEXT, at INTEGER
        ) STRICT;
        CREATE INDEX meals_animal ON zoo_meals (animal, day);
        CREATE INDEX meals_day ON zoo_meals (day);`)
    const shed = db.prepare('INSERT INTO zoo_sheds VALUES (?, ?)')
    const animal = db.prepare('INSERT INTO zoo_animals VALUES (?, ?, ?, ?, ?, ?, ?)')
    const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    // The parts of a row are in the order of the columns
    for (const one of farm.sheds) shed.run(...Object.values(one))
    for (const one of farm.animals) animal.run(...Object.values(one))
    for (const one of farm.meals) meal.run(...Object.values(one))
    return db
}

const text = (key: string) => ({ key, label: key, type: 'text' }) as const
const number = (key: string) =>
    ({ key, label: key, type: 'number', aggregates: ['sum', 'count'] }) as const
const amountOf = (key: string) =>
    ({
        key,
        label: key,
        type: 'money',
        currency: 'currency',
        aggregates: ['sum', 'avg', 'min', 'max', 'count'],
    }) as const
const linkTo = (key: string, target: string) =>
    ({ key, label: key, target, cardinality: 'toOne', field: key }) as const

const FARM: ReportSource[] = [
    {
        key: 'zoo.meals',
        label: 'Meals',
        reads: { collection: 'zoo/meals' },
        fields: [
            text('kind'),
            { key: 'day', label: 'Day', type: 'date', textDay: true },
            { key: 'at', label: 'At', type: 'datetime' },
            { ...number('grams'), aggregates: ['sum', 'count'] },
            text('currency'),
            amountOf('cost'),
        ],
        links: [linkTo('animal', 'zoo.animals')],
    },
    {
        key: 'zoo.animals',
        label: 'Animals',
        reads: { collection: 'zoo/animals' },
        fields: [
            text('name'),
            text('species'),
            { ...number('weight'), aggregates: ['sum'] },
            // Both amounts can stand in one formula, also where a row breaks this
            { ...text('currency'), sameCurrencyAs: 'zoo.meals.currency' },
            amountOf('price'),
        ],
        links: [linkTo('shed', 'zoo.sheds')],
    },
    {
        key: 'zoo.sheds',
        label: 'Sheds',
        reads: { collection: 'zoo/sheds' },
        fields: [text('name')],
        links: [],
    },
]
const sources = buildSources(FARM, null)

export function loadFarm(spec: object, shipped?: ReadonlyMap<string, readonly ParamDef[]>) {
    const loaded = loadSpec({ version: 4, source: 'zoo.meals', ...spec }, sources.sources, shipped)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    return loaded.spec
}

const idsOf = (rows: readonly { id: string }[]) => rows.map(({ id }) => id)

export interface FarmReader {
    readonly db: NodeDatabase
    readonly seen: Farm
}

export function readFarm({ db, seen }: FarmReader) {
    const visible: Visible = {
        'zoo/sheds': idsOf(seen.sheds),
        'zoo/animals': idsOf(seen.animals),
        'zoo/meals': idsOf(seen.meals),
    }
    return nodeRead(db, visible)
}

/** Runs a report of the farm as the reader who sees `seen`. */
export function runFarm(
    reader: FarmReader,
    spec: RunInput['spec'],
    { options, ...input }: Partial<RunInput> & { options?: RunOptions } = {}
) {
    return runReport({
        spec,
        params: {},
        options: { today: '2026-03-15', expandAll: true, ...options },
        reader: { query: {} } as ReportReader,
        reading: readFarm(reader),
        sources,
        ...input,
    })
}
