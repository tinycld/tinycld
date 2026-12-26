import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'

/** What a report view shows: a saved report, or a draft that is not saved. */
export type ViewSource = { kind: 'saved'; reportId: string } | { kind: 'draft'; spec: ReportSpec }

export type ViewState =
    | 'loading'
    | 'incomplete'
    | 'error'
    | 'timeout'
    | 'too-large'
    | 'invalid'
    | 'missing'
    | 'no-access'
    | 'refused'
    | 'empty'
    | 'ready'
