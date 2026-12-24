import { recordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { splitValues } from '@tinycld/core/shared/lib/forms/values'
import type { ZodTypeAny } from 'zod'

/**
 * The schema of a record form with the limit of its custom fields, as the server has it. The problem is on the field
 * that takes the most, so it shows there and in the summary before the save. `sent` gives what the save writes.
 */
export function withRecordSizeLimit<Schema extends ZodTypeAny>(
    schema: Schema,
    definition: FormDefinition,
    host: FormHostDef,
    sent: (values: FormValues) => FormValues
): Schema {
    return schema.superRefine(
        (values, ctx) => {
            const { fields } = splitValues(host, definition, sent(values as FormValues))
            const problem = recordSizeProblem(definition, fields)
            if (problem === null) return
            ctx.addIssue({ code: 'custom', path: [problem.key], message: problem.message })
        },
        { when: () => true }
    )
}
