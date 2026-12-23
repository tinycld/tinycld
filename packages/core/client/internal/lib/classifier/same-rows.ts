import type { TaxonomyRowValues } from '@tinycld/core/client/lib/classifier/taxonomy-schema'

export const isSameRow = (a: TaxonomyRowValues, b: TaxonomyRowValues | undefined) =>
    a.id === b?.id &&
    a.name === b.name &&
    a.assignWhen === b.assignWhen &&
    a.autoAction === b.autoAction

export const areSameRows = (a: readonly TaxonomyRowValues[], b: readonly TaxonomyRowValues[]) =>
    a.length === b.length && a.every((row, index) => isSameRow(row, b[index]))
