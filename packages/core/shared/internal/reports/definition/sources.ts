import type {
    Aggregate,
    FieldType,
    SelectOption,
} from '@tinycld/core/shared/internal/reports/types'

/** What `loadSpec` reads of a source. The registry on the server makes these from the declarations of the packages. */
export interface SourceField {
    key: string
    label: string
    type: Exclude<FieldType, 'percent' | 'month' | 'quarter' | 'year' | 'fiscalYear' | 'day'>
    /** The aggregates that a report may use. Absent: `count` and `countDistinct`. */
    aggregates?: readonly Aggregate[]
    /** The key of the text field with the currency of each row. Absent: the currency of the source. */
    currency?: string
    /** The options of a `select` field, in the declared order. */
    options?: readonly SelectOption[]
    /** The `<source>.<field>` of the currency that this currency field always equals. */
    sameCurrencyAs?: string
    /** The column holds a day as text. */
    textDay?: boolean
}

export interface SourceLink {
    key: string
    label: string
    /** The key of the source at the end of the link. */
    target: string
    cardinality: 'toOne' | 'toMany'
    /** toOne: the field of this source that holds the id. */
    field?: string
    /** toMany: the field of the target that holds the id of this source. */
    backField?: string
}

export interface SourceDefinition {
    key: string
    label: string
    fields: readonly SourceField[]
    links: readonly SourceLink[]
    /** The present key for each old key of a field or a link. */
    aliases?: Readonly<Record<string, string>>
}

export type SourceMap = ReadonlyMap<string, SourceDefinition>

export const ID_FIELD: SourceField = {
    key: 'id',
    label: 'ID',
    type: 'relation',
    aggregates: ['count', 'countDistinct'],
}

/** Each source has the field `id`, which no declaration names. */
export function fieldOf(source: SourceDefinition, key: string): SourceField | undefined {
    if (key === ID_FIELD.key) return ID_FIELD
    return source.fields.find(field => field.key === key)
}

export function linkOf(source: SourceDefinition, key: string): SourceLink | undefined {
    return source.links.find(link => link.key === key)
}

/** The aggregates of a field that names none. */
export const PLAIN_AGGREGATES: readonly Aggregate[] = ['count', 'countDistinct']

export function allowsAggregate(field: SourceField, aggregate: Aggregate): boolean {
    return (field.aggregates ?? PLAIN_AGGREGATES).includes(aggregate)
}
