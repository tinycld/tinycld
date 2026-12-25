import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { readForm } from './form'

// The mark `broken` of a saved report: why it cannot run.

export const brokenSchema = z.object({
    status: z.number(),
    problems: z.record(z.string(), z.object({ code: z.string(), message: z.string() })),
    more: z.number().optional(),
})
export type BrokenMark = z.infer<typeof brokenSchema>

export function parseBroken(value: unknown): BrokenMark | null {
    const parsed = brokenSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/** A definition that this version of the app cannot read. */
export const UNREADABLE_SPEC: BrokenMark = {
    status: 400,
    problems: {
        spec: {
            code: 'unreadable',
            message: 'This report was saved by a newer version of the app.',
        },
    },
}

/** The server refuses to copy a report that cannot run, so the app offers a copy only of one that can. */
export function canCopyReport(report: { spec: unknown; broken: unknown }): boolean {
    return parseBroken(report.broken) === null && 'spec' in readForm(report.spec)
}

export function brokenProblems(mark: BrokenMark) {
    return Object.entries(mark.problems)
        .map(([path, { code, message }]) => ({ path, code, message }))
        .sort((a, b) => a.path.localeCompare(b.path))
}
