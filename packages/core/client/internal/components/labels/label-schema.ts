import { z } from '@tinycld/core/client/ui/form'

export const labelSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .max(50, 'Name must be 50 characters or fewer'),
    color: z.string().min(1, 'Pick a color'),
    /** A label for each member. It is fixed after the label is made. */
    isShared: z.boolean(),
})

export type LabelValues = z.infer<typeof labelSchema>
