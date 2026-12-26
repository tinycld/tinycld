import { FerrobaseError } from '@ferrobase/client'
import { readForm } from '@tinycld/core/shared/internal/reports/definition/form'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    hasTooManyParts,
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import { isJsonLarger } from '@tinycld/core/shared/lib/json-size'

/**
 * The definition of a saved report as the client reads it, the only place that does. Null for one of another version or
 * with a wrong form. Whether its sources exist, only the server says.
 */
export function readStoredDefinition(value: unknown): ReportSpec | null {
    const read = readForm(value)
    return 'spec' in read ? read.spec : null
}

const sortedKeys = (_key: string, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
}

/**
 * A definition as text, to compare two: the order of the keys does not count. The builder writes another order than the
 * client reads.
 */
export function definitionText(spec: ReportSpec | null): string {
    return JSON.stringify(spec, sortedKeys)
}

function tooLarge(message: string) {
    return new FerrobaseError('rejected', message, undefined, {
        reason: 'spec_too_large',
        field: 'spec',
    })
}

/**
 * Throws the refusal of the server for a definition over a limit, before it is sent: the server copies the whole record
 * into its hooks, and a large one can end there in a time limit with no reason. The texts are those of the server.
 */
export function refuseTooLarge(spec: ReportSpec): void {
    if (isJsonLarger(spec, MOST_DEFINITION_BYTES)) {
        throw tooLarge(
            `The definition of a report has at most ${MOST_DEFINITION_BYTES / 1024} KiB.`
        )
    }
    if (hasTooManyParts(spec)) {
        const most = `${MOST_DEFINITION_PARTS / 1000},000 names and values`
        throw tooLarge(
            `The definition of a report has at most ${most}. Remove some of its columns, filters or groups.`
        )
    }
}
