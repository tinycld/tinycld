import { z } from '@tinycld/core/client/ui/form'
import { LABEL_COLOR_MAX, LABEL_NAME_MAX } from '@tinycld/core/shared/internal/lib/label-limits'

export const labelSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .max(LABEL_NAME_MAX, `Name must be ${LABEL_NAME_MAX} characters or fewer`),
    color: z.string().min(1, 'Pick a color').max(LABEL_COLOR_MAX, 'Pick another color'),
    /** A label for each member. It is fixed after the label is made. */
    isShared: z.boolean(),
})

export type LabelValues = z.infer<typeof labelSchema>
