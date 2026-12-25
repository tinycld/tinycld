import {
    ID_FIELD,
    PLAIN_AGGREGATES,
    type SourceMap,
} from '@tinycld/core/shared/internal/reports/definition/sources'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'

/**
 * The sources as the editor of a report offers them. `sources` can have only the ones that a person can open, so a link to
 * another one is left out.
 */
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
        links: links
            .filter(({ target }) => sources.has(target))
            .map(({ key, label, target, cardinality }) => ({ key, label, target, cardinality })),
    }))
}
