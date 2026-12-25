import { readFileSync } from 'node:fs'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import type {
    SourceDefinition,
    SourceMap,
} from '@tinycld/core/shared/internal/reports/definition/sources'
import { describe, expect, test } from 'vitest'

// The definitions of the recorded runs of the Go engine: each one that ran loads, and each one that the engine refused for
// its definition is refused with the same status, at the same parts, with the same codes.

const TOPICS = ['flat', 'groups', 'formulas', 'pivot', 'layout', 'nest', 'drill'] as const

interface Refusal {
    status: number
    problems: Record<string, { code: string; message: string }>
}

interface Topic {
    sources: Record<string, SourceDefinition>
    /** `refused` has the sources that the app of the run does not have. */
    fixtures: Record<string, { sources: string[]; refused?: Record<string, string> }>
    specs: Record<string, unknown>
    cases: { name: string; fixture: string; spec: string; refusal?: Refusal }[]
}

const readTopic = (topic: string): Topic =>
    JSON.parse(readFileSync(`${import.meta.dirname}/corpus/${topic}.json`, 'utf8'))

/** Two fixtures can have a source of one key. The second one has the name `zoo.animals~2` in the file. */
function sourcesOf({ sources, fixtures }: Topic, fixture: string): SourceMap {
    const { sources: names = [], refused = {} } = fixtures[fixture] ?? {}
    const found = names.filter(name => !(name in refused)).flatMap(name => sources[name] ?? [])
    return new Map(found.map(source => [source.key, source]))
}

// The report that each drill of the recorded runs opens
const DRILL_TARGET = {
    version: 4,
    source: 'zoo.feedings',
    params: [
        { id: 'period', type: 'dateRange', default: { preset: 'allDates' } },
        {
            id: 'animals',
            type: 'choice',
            multiple: true,
            optionsFrom: {
                source: 'zoo.animals',
                value: [{ field: 'id' }],
                label: [{ field: 'name' }],
                group: [{ field: 'species' }],
            },
        },
        {
            id: 'species',
            type: 'choice',
            optionsFrom: {
                source: 'zoo.animals',
                value: [{ field: 'species' }],
                label: [{ field: 'species' }],
            },
        },
        { id: 'fedOn', type: 'date' },
        { id: 'asOf', type: 'asOf' },
        { id: 'note', type: 'text' },
        { id: 'cap', type: 'amount' },
    ],
    columns: [
        { id: 'note', path: [{ field: 'note' }] },
        { id: 'grams', path: [{ field: 'grams' }], aggregate: 'sum' },
    ],
}

function shippedReports(sources: SourceMap): Map<string, readonly ParamDef[]> {
    const target = loadSpec(DRILL_TARGET, sources)
    if ('refusal' in target) throw new Error(JSON.stringify(target.refusal))
    return new Map([['zoo.drill_target', target.spec.definition.params ?? []]])
}

const partsOf = (refusal: Refusal | undefined) =>
    refusal
        ? {
              status: refusal.status,
              codes: Object.fromEntries(
                  Object.entries(refusal.problems).map(([path, { code }]) => [path, code])
              ),
          }
        : 'loads'

/** The run finds these: the values of its params and options, the rows, and the total of an amount. */
function isOfTheRun({ problems }: Refusal): boolean {
    return Object.entries(problems).some(
        ([path, { code }]) =>
            path.startsWith('options.') ||
            /^params\.[A-Za-z]/.test(path) ||
            path.endsWith('.optionsFrom.where') ||
            code === 'amount_too_large'
    )
}

describe.each(TOPICS)('%s', topic => {
    const content = readTopic(topic)

    test('each definition loads, or is refused as the engine refused it', () => {
        const found: Record<string, unknown> = {}
        const wanted: Record<string, unknown> = {}
        for (const { name, fixture, spec, refusal } of content.cases) {
            const sources = sourcesOf(content, fixture)
            const shipped = topic === 'drill' ? shippedReports(sources) : undefined
            const loaded = loadSpec(content.specs[spec], sources, shipped)
            const key = `${name} ${fixture} ${spec}`
            found[key] = partsOf('refusal' in loaded ? loaded.refusal : undefined)
            const isRefused = refusal && !isOfTheRun(refusal)
            // A definition can have more than one run
            if (isRefused || !(key in wanted))
                wanted[key] = partsOf(isRefused ? refusal : undefined)
        }
        expect(found).toEqual(wanted)
    })
})

interface RefusedDefinition {
    tests: string[]
    sources: number[]
    shipped?: Record<string, ParamDef[] | null>
    status: number
    problems: Record<string, string>
    spec: unknown
}

// Where the checks say more than the Go engine, or say it at a better place
const DIFFERENCES: Record<string, string> = {
    TestABrokenMarkIsBounded: 'the list ends at 50 problems',
    TestValidateRefusesAFormulaChainThatDoubles: 'the list ends at 50 problems',
    TestADrillIsRefusedWhereItsPivotOrFormDoesNotFit: 'the path goes to the part of the range',
    TestASortFormulaMayLookUp: 'a fault of the form hides the faults of the names',
    TestDisplayLayoutsAreChecked: 'a fault of the form hides the faults of the names',
    TestWriteInRefusals: 'Go also refused the path that it had removed',
}

/** Go had the form of the whole definition at one path, and the form of a header line at the line. */
const isBelow = (path: string, above: string) => above === 'spec' || path.startsWith(`${above}.`)

/** The path of a cell of a computed row had `formula` in it, which the definition does not have. */
const partOf = (path: string) => path.replace(/^(layout\.\d+)\.formula\.cells\./, '$1.cells.')

test('each definition that the Go checks refused is refused at the same parts', () => {
    const { sources, cases }: { sources: SourceDefinition[]; cases: RefusedDefinition[] } =
        JSON.parse(readFileSync(`${import.meta.dirname}/corpus/refusals.json`, 'utf8'))
    const wrong: string[] = []
    const differ = new Set<string>()
    for (const { tests, sources: ids, shipped = {}, status, problems, spec } of cases) {
        const known = ids.flatMap(id => sources[id] ?? [])
        const reports = Object.entries(shipped).map(([key, defs]) => [key, defs ?? []] as const)
        const loaded = loadSpec(
            spec,
            new Map(known.map(source => [source.key, source])),
            new Map(reports)
        )
        const refusal = 'refusal' in loaded ? loaded.refusal : undefined
        const found = Object.entries(refusal?.problems ?? {}).map(
            ([path, { code }]) => [path, code] as const
        )
        const wanted = Object.entries(problems).map(([path, code]) => [partOf(path), code] as const)
        const isEqual =
            refusal?.status === status &&
            found.length === wanted.length &&
            wanted.every(([path, code]) =>
                found.some(([own, ownCode]) => {
                    const isPart = own === path || (code === 'invalid' && isBelow(own, path))
                    return isPart && ownCode === code
                })
            )
        if (isEqual) continue
        const reason = tests.find(name => name in DIFFERENCES)
        if (reason && refusal?.status === status) differ.add(reason)
        else wrong.push(JSON.stringify({ tests, wanted, status, refusal, spec }))
    }
    expect(wrong).toEqual([])
    expect([...differ].sort()).toEqual(Object.keys(DIFFERENCES).sort())
})

// The reports of a ledger, with the size of the largest real ones
test('each definition of the ledger loads', () => {
    const read = (file: string) =>
        JSON.parse(readFileSync(`${import.meta.dirname}/corpus/ledger/${file}.json`, 'utf8'))
    const fixture: { fixture: { sources: Record<string, SourceDefinition> }; spec: unknown } =
        read('fixture')
    const sources = new Map(Object.entries(fixture.fixture.sources))
    const { runs }: { runs: { name: string; spec: unknown }[] } = read('layout300')
    const specs = [{ name: 'fixture', spec: fixture.spec }, ...runs]
    expect(specs).toHaveLength(4)
    for (const { name, spec } of specs) {
        const loaded = loadSpec(spec, sources)
        expect('refusal' in loaded ? loaded.refusal : null, name).toBeNull()
    }
})
