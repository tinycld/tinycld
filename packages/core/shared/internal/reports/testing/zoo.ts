import type {
    SourceDefinition,
    SourceField,
    SourceLink,
    SourceMap,
} from '@tinycld/core/shared/internal/reports/definition/sources'
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

// The sources of the tests of the reports: a zoo. No package has these. They are the ones of the recorded results in
// server/internal/reports/corpus.

const MIN_MAX: readonly Aggregate[] = ['min', 'max', 'count', 'countDistinct']
const FIGURE: readonly Aggregate[] = ['sum', 'avg', ...MIN_MAX]

const text = (key: string, more: Partial<SourceField> = {}): SourceField => ({
    key,
    label: labelOf(key),
    type: 'text',
    ...more,
})
const figure = (key: string, type: 'number' | 'money', currency?: string): SourceField => ({
    key,
    label: labelOf(key),
    type,
    aggregates: FIGURE,
    ...(currency && { currency }),
})
const day = (key: string): SourceField => ({
    key,
    label: labelOf(key),
    type: 'date',
    aggregates: MIN_MAX,
})
const toOne = (key: string, target: string): SourceLink => ({
    key,
    label: labelOf(key),
    target,
    cardinality: 'toOne',
    field: key,
})
const toMany = (key: string, target: string, backField: string): SourceLink => ({
    key,
    label: labelOf(key),
    target,
    cardinality: 'toMany',
    backField,
})

function labelOf(key: string): string {
    const words = key.replaceAll('_', ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
}

const SOURCES: SourceDefinition[] = [
    {
        key: 'zoo.people',
        label: 'People',
        fields: [text('name', { aggregates: MIN_MAX })],
        links: [],
    },
    {
        key: 'zoo.sites',
        label: 'Sites',
        fields: [
            text('name'),
            {
                key: 'region',
                label: 'Region',
                type: 'select',
                options: [
                    { value: 'north', label: 'North' },
                    { value: 'south', label: 'South' },
                ],
            },
        ],
        links: [toMany('animals', 'zoo.animals', 'site')],
    },
    {
        key: 'zoo.animals',
        label: 'Animals',
        fields: [
            text('name', { aggregates: MIN_MAX }),
            text('species'),
            figure('weight', 'number'),
            figure('price', 'money'),
            day('born'),
            { key: 'active', label: 'Active', type: 'bool' },
            figure('fee', 'money', 'fee_currency'),
            text('fee_currency'),
        ],
        links: [
            toOne('site', 'zoo.sites'),
            toOne('owner', 'zoo.people'),
            toOne('vault', 'zoo.vault'),
            toMany('feedings', 'zoo.feedings', 'animal'),
            toMany('keepers', 'zoo.keepers', 'animal'),
        ],
        aliases: { mass: 'weight' },
    },
    {
        key: 'zoo.feedings',
        label: 'Feedings',
        fields: [
            figure('cost', 'money', 'currency'),
            text('currency'),
            figure('grams', 'number'),
            day('fed'),
            text('note'),
            { ...day('due'), textDay: true },
        ],
        links: [toOne('animal', 'zoo.animals')],
    },
    {
        key: 'zoo.keepers',
        label: 'Keepers',
        fields: [],
        links: [toOne('user', 'zoo.people'), toOne('animal', 'zoo.animals')],
    },
    {
        key: 'zoo.vault',
        label: 'Vault',
        fields: [text('name')],
        links: [toOne('animal', 'zoo.animals')],
    },
]

export const zooSources: SourceMap = new Map(SOURCES.map(source => [source.key, source]))
