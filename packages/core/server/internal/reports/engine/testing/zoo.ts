import type { Visible } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import type { ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import type {
    SourceField,
    SourceLink,
} from '@tinycld/core/shared/internal/reports/definition/sources'
import type { CellValue, Notice, RunResult } from '@tinycld/core/shared/internal/reports/types'

// The app of a recorded run of the Go engine: its tables with their rows, its sources, and what each reader sees.
// `docs/v1/reports-baseline.md` has the form of the files.

type Packed = readonly [keys: number, ...values: unknown[]]

export interface RecordedSource {
    key: string
    label: string
    collection?: string
    parts?: {
        collection: string
        columns: Record<string, string>
        values?: Record<string, CellValue>
    }[]
    fields: (SourceField & { column?: string })[]
    links?: SourceLink[]
    aliases?: Record<string, string>
    watch?: string[]
    notLive?: boolean
    hooks?: HookName[]
}

export interface RecordedCollection {
    fields: Record<string, string>
    rows: number[]
    listRule: string | null
    /** The SQL of a view. */
    view?: string
}

interface RecordedFixture {
    sources: string[]
    refused?: Record<string, string>
    collections: string[]
    users: Record<string, { id: string; visible: string[] }>
}

type HookName = 'admit' | 'currency' | 'fiscalStartMonth' | 'heading'
/** The answers of the functions of the sources in one run, by the key of the source. */
export type HookAnswers = Readonly<Record<string, Readonly<Partial<Record<HookName, unknown>>>>>

export interface RecordedCase {
    name: string
    fixture: string
    spec: string
    user: string
    params?: Record<string, unknown>
    options?: {
        today?: string
        limit?: number
        timeZone?: string
        sort?: { col: string; dir?: string }[]
        expandAll?: boolean
        expand?: unknown[][]
        collapse?: unknown[][]
    }
    limits?: { foldCap?: number; maxPage?: number; rowCap?: number }
    cursor?: { area: string; case: string } | { text: string }
    hooks?: number
    result?: { page: unknown; rows: number[] } & Record<string, unknown>
    refusal?: { status: number; message: string; problems: Record<string, unknown> }
}

export interface RecordedFile {
    sources: Record<string, RecordedSource>
    collections: Record<string, RecordedCollection>
    fixtures: Record<string, RecordedFixture>
    visible: Record<string, string[]>
    specs: Record<string, unknown>
    keys: string[][]
    records: Packed[]
    rows: Packed[]
    parts: unknown[]
    cases: RecordedCase[]
}

interface Database {
    exec(text: string): void
    prepare(text: string): { run(...values: (null | string | number | bigint)[]): unknown }
}

const unpacked = ({ keys }: RecordedFile, packed: Packed | undefined): Record<string, unknown> => {
    const [names, ...values] = packed ?? [-1]
    return Object.fromEntries((keys[names] ?? []).map((key, i) => [key, values[i]]))
}

/** The text before `~`: two fixtures can have a source or a collection of one name. */
const realName = (name: string) => name.split('~')[0] ?? name

/** `zoo_feedings` is `zoo/feedings`. A collection of core has no package. */
const address = (name: string) => realName(name).replace(/^zoo_/, 'zoo/')

/** A whole number that JavaScript cannot hold is `{ $int: '…' }`. */
function stored(value: unknown): null | string | number | bigint {
    if (value === null || value === undefined) return null
    if (typeof value === 'string' || typeof value === 'number') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    if (typeof value === 'object' && '$int' in value) return BigInt(String(value.$int))
    return JSON.stringify(value)
}

function columnType(type: string, values: readonly unknown[]): string {
    if (type === 'number') {
        const isReal = values.some(
            value => typeof value === 'number' && !Number.isSafeInteger(value)
        )
        return isReal ? 'REAL' : 'INTEGER'
    }
    return ['bool', 'date', 'autodate'].includes(type) ? 'INTEGER' : 'TEXT'
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`

/** Makes the tables of a fixture in an empty database. */
export function fillZoo(db: Database, file: RecordedFile, fixture: string) {
    db.exec('BEGIN')
    for (const name of file.fixtures[fixture]?.collections ?? []) {
        const { fields = {}, rows = [] } = file.collections[name] ?? {}
        const records = rows.map(n => unpacked(file, file.records[n]))
        const keys = Object.keys(fields)
        const columns = keys.map(key => {
            const type = columnType(
                fields[key] ?? '',
                records.map(record => record[key])
            )
            return `${quoted(key)} ${type}${key === 'id' ? ' PRIMARY KEY NOT NULL' : ''}`
        })
        const table = quoted(realName(name))
        db.exec(`CREATE TABLE ${table} (${columns.join(', ')}) STRICT`)
        const insert = db.prepare(`INSERT INTO ${table} VALUES (${keys.map(() => '?').join(', ')})`)
        for (const record of records) insert.run(...keys.map(key => stored(record[key])))
    }
    db.exec('COMMIT')
}

/** The rows that a reader sees. A collection that is not in the recording has no visible row. */
export function visibleTo(file: RecordedFile, fixture: string, user: string): Visible {
    const { collections = [], users = {} } = file.fixtures[fixture] ?? {}
    const visible = users[user]?.visible ?? []
    return Object.fromEntries(
        collections.map(name => {
            const key = visible.find(one => realName(one) === realName(name))
            return [address(name), file.visible[key ?? ''] ?? []]
        })
    )
}

function hookOf<Answer>(source: string, name: HookName, answers: HookAnswers) {
    return async (): Promise<Answer> => {
        const recorded = answers[source] ?? {}
        // To go on with an empty value could give an equal result by chance
        if (!(name in recorded)) {
            throw new Error(`The engine called ${name} of ${source}, and the case has no answer`)
        }
        return recorded[name] as Answer
    }
}

/** The sources of a fixture. Their functions give the recorded answers. */
export function zooSources(
    file: RecordedFile,
    fixture: string,
    answers: HookAnswers
): ReportSource[] {
    const { sources = [], refused = {} } = file.fixtures[fixture] ?? {}
    const names = sources.filter(name => !(name in refused))
    return names.map(name => {
        const source = file.sources[name]
        if (!source) throw new Error(`there is no source ${name}`)
        const { collection, parts, hooks = [], links = [], watch, ...rest } = source
        const has = (hook: HookName) => hooks.includes(hook)
        const { key } = source
        return {
            ...rest,
            links,
            reads: parts
                ? {
                      parts: parts.map(({ collection: name, columns, values = {} }) => ({
                          collection: address(name),
                          columns,
                          values: values as Record<string, string | number | boolean>,
                      })),
                  }
                : { collection: address(collection ?? '') },
            ...(watch && { watch: watch.map(address) }),
            ...(has('currency') && { currency: hookOf<string>(key, 'currency', answers) }),
            ...(has('heading') && { heading: hookOf<string>(key, 'heading', answers) }),
            ...(has('fiscalStartMonth') && {
                fiscalStartMonth: hookOf<number>(key, 'fiscalStartMonth', answers),
            }),
        }
    })
}

/** The recorded result, with its topics as addresses. */
export function recordedResult(file: RecordedFile, { result }: RecordedCase) {
    if (!result) return
    const { page, rows, ...parts } = result
    const values = Object.entries(parts).map(([key, n]) => [key, file.parts[Number(n)]])
    const found = Object.fromEntries(values) as Pick<RunResult, 'columns' | 'topics'>
    return {
        ...found,
        topics: found.topics.map(topic => address(topic.replace('collection/', ''))),
        page,
        rows: rows.map(n => {
            const row = unpacked(file, file.rows[n])
            return row.cells ? { ...row, cells: unpacked(file, row.cells as Packed) } : row
        }),
    }
}

/** The recorded result of a report with totals apart and blank cells. The notice of Go had no sentence for the cells. */
export function withBlankCellsNamed<T extends object>(result: T): T {
    const { notices = [] } = result as { notices?: readonly Notice[] }
    const named = notices.map(notice => {
        const [totals = notice.message, ...others] = notice.parts ?? []
        const cells = 'A looked-up total mixes currencies, so it shows no value.'
        const parts = [totals, cells, ...others]
        return { ...notice, message: parts.join(' '), parts }
    })
    return { ...result, notices: named }
}

const collectionAt = (file: RecordedFile, fixture: string, topic: string) => {
    const names = file.fixtures[fixture]?.collections ?? []
    return file.collections[names.find(name => address(name) === topic) ?? '']
}

/** The tables that a view reads, or nothing for a collection that is no view. */
export function tablesOfView(file: RecordedFile, fixture: string, topic: string): string[] {
    const { view = '' } = collectionAt(file, fixture, topic) ?? {}
    return [...view.matchAll(/\bzoo_[a-z_]+/g)].map(([name]) => address(name))
}

/** The collections, and those that their rules read. */
export function withRules(file: RecordedFile, fixture: string, topics: readonly string[]) {
    const named = topics.flatMap(topic => {
        const { listRule, fields = {} } = collectionAt(file, fixture, topic) ?? {}
        const rule = listRule ?? ''
        // `@collection.zoo_keepers.user`, `@collection.zoo_keepers:me.user` and `zoo_keepers_via_animal.user`
        const names = rule.matchAll(/\b(zoo_[a-z_]+?)(?:_via_[a-z_]+|:[a-z]+)?\./g)
        // `pet.owner` of a relation
        const relations = [...rule.matchAll(/(?<![\w.@:])([a-z_]+)\./g)].flatMap(
            ([, field = '']) => /^relation (.+)$/.exec(fields[field] ?? '')?.[1] ?? []
        )
        // What a rule asks of the reader, other than the id, is a field of a record
        const reader = /@request\.auth\.(?!id\b)/.test(rule) ? ['users'] : []
        return [...[...names].map(([, name = '']) => name), ...relations, ...reader].map(address)
    })
    return [...new Set([...topics, ...named])].sort()
}
