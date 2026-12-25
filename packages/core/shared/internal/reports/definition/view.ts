import type { RunResult } from '@tinycld/core/shared/internal/reports/types'
import type { DisplayFit, ParamDef, ReportSpec, SpecHeaderLine } from './schema'

/** One line under the period of a report. Its id is the param that it names, or `header-<i>` for a line of `header`. */
export interface HeaderLine {
    id: string
    text: string
}

/**
 * The header lines of a run with their ids: first one for each choice param with a `header`, then one for each line of the
 * definition's `header`. '' is a line with no value: it is not shown, and the lines after it keep their ids.
 */
export function headerLinesOf(
    spec: { params?: readonly ParamDef[] | null; header?: readonly SpecHeaderLine[] | null },
    result: Pick<RunResult, 'headerLines'>
): HeaderLine[] {
    const params = (spec.params ?? []).filter(param => param.type === 'choice' && param.header)
    const ids = [...params.map(({ id }) => id), ...(spec.header ?? []).map((_, i) => `header-${i}`)]
    return ids
        .map((id, i) => ({ id, text: result.headerLines[i] ?? '' }))
        .filter(({ text }) => text !== '')
}

/** The settings that the table reads besides the arrangements. */
export function displayFitOf(spec: Pick<ReportSpec, 'display'> | null | undefined): DisplayFit {
    const { oneLine, columns } = spec?.display ?? {}
    return { ...(oneLine && { oneLine }), ...(columns && { columns }) }
}
