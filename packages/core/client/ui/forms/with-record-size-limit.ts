import type { RecordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import type { ZodTypeAny } from 'zod'

/** Where the problem shows: at its field, or above the form when no cell shows that field. */
export const pathOfSize = ({ key, isShown }: RecordSizeProblem) => (isShown ? key : 'root')

/** The schema of a record form with the problem that the size of its custom fields has now, as the server would say it. */
export function withRecordSizeLimit<Schema extends ZodTypeAny>(
    schema: Schema,
    problem: RecordSizeProblem | null
): Schema {
    if (problem === null) return schema
    return schema.superRefine(
        (_values, ctx) =>
            ctx.addIssue({ code: 'custom', path: [pathOfSize(problem)], message: problem.message }),
        { when: () => true }
    )
}
