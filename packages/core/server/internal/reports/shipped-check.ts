// Whether the server can save a shipped report. The build job and `scripts/report-sources.mjs` use it, so this file has
// no `ferrobase:server`.
import type { ShippedReport } from '@tinycld/core/server/internal/reports/source-types'
import type { ShippedReports } from '@tinycld/core/shared/internal/reports/definition/binding'
import { readForm } from '@tinycld/core/shared/internal/reports/definition/form'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { SourceMap } from '@tinycld/core/shared/internal/reports/definition/sources'
import {
    hasTooManyParts,
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
    MOST_DESCRIPTION,
    MOST_TITLE,
} from '@tinycld/core/shared/internal/reports/limits'

/** The params of each shipped report that has a definition of a correct form, for the drills that open it. */
export function shippedParams(shipped: readonly ShippedReport[]): ShippedReports {
    return new Map(
        shipped.flatMap(({ key, spec }) => {
            const form = readForm(spec)
            return 'spec' in form ? [[key, form.spec.params ?? []] as const] : []
        })
    )
}

const lengthOf = (text: string) => Array.from(text).length

/** The hooks refuse these too. A refusal there would stop the job. */
function headProblems({ title, description = '', revision }: ShippedReport) {
    const problems: string[] = []
    const name = title.trim()
    if (name === '') problems.push('it needs a title')
    if (lengthOf(name) > MOST_TITLE) problems.push('the title has at most 200 characters')
    if (lengthOf(description) > MOST_DESCRIPTION) {
        problems.push('the description has at most 2,000 characters')
    }
    if (!Number.isSafeInteger(revision) || revision < 1) {
        problems.push('the revision is a whole number from 1')
    }
    return problems
}

function specProblems(spec: unknown, sources: SourceMap, shipped: ShippedReports) {
    const bytes = new TextEncoder().encode(JSON.stringify(spec) ?? '').length
    if (bytes > MOST_DEFINITION_BYTES) {
        return [`the definition has at most ${MOST_DEFINITION_BYTES / 1024} KiB`]
    }
    if (hasTooManyParts(spec)) {
        return [`the definition has at most ${MOST_DEFINITION_PARTS} parts`]
    }
    const loaded = loadSpec(spec, sources, shipped)
    if ('spec' in loaded) return []
    return Object.entries(loaded.refusal.problems).map(
        ([path, { message }]) => `${path}: ${message}`
    )
}

/** What is wrong with a shipped report. An empty list: the server can save it. */
export function shippedProblems(
    report: ShippedReport,
    sources: SourceMap,
    shipped: ShippedReports
): string[] {
    return [...headProblems(report), ...specProblems(report.spec, sources, shipped)]
}
