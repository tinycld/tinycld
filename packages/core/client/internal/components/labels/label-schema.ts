import { z } from '@tinycld/core/client/ui/form'
import { LABEL_COLOR_MAX, LABEL_NAME_MAX } from '@tinycld/core/shared/internal/lib/label-limits'
import { isAtMost } from '@tinycld/core/shared/internal/lib/text-length'

export const labelSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .refine(isAtMost(LABEL_NAME_MAX), `Name must be ${LABEL_NAME_MAX} characters or fewer`),
    color: z
        .string()
        .min(1, 'Pick a color')
        .refine(isAtMost(LABEL_COLOR_MAX), 'Pick another color'),
    /** A label for each member. It is fixed after the label is made. */
    isShared: z.boolean(),
})

export type LabelValues = z.infer<typeof labelSchema>
