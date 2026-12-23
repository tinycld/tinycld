import { z } from '@tinycld/core/client/ui/form'

/** The server counts characters. `max` of zod counts an emoji as two. */
const MAX_NAME = 100

export const groupSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .refine(
            name => [...name].length <= MAX_NAME,
            `Name must be ${MAX_NAME} characters or fewer`
        ),
    description: z.string().trim().max(500, 'Description must be 500 characters or fewer'),
})

export type GroupValues = z.infer<typeof groupSchema>
