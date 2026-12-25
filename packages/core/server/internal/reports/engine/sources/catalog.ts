import {
    ID_FIELD,
    PLAIN_AGGREGATES,
    type SourceMap,
} from '@tinycld/core/shared/internal/reports/definition/sources'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'

/** The sources as the editor of a report offers them. */
export function catalogOf(sources: SourceMap): CatalogSource[] {
    return [...sources.values()].map(({ key, label, fields, links }) => ({
        key,
        label,
        fields: [ID_FIELD, ...fields].map(field => ({
            key: field.key,
            label: field.label,
            type: field.type,
            aggregates: [...(field.aggregates ?? PLAIN_AGGREGATES)],
            ...(field.options && { options: [...field.options] }),
            ...(field.currency && { currency: field.currency }),
        })),
        links: links.map(({ key, label, target, cardinality }) => ({
            key,
            label,
            target,
            cardinality,
        })),
    }))
}
