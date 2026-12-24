import { z } from '@tinycld/core/client/ui/form'
import {
    GROUP_DESCRIPTION_MAX,
    GROUP_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/group-limits'

export const groupSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        // The server counts characters. `max` of zod counts an emoji as two.
        .refine(
            name => [...name].length <= GROUP_NAME_MAX,
            `Name must be ${GROUP_NAME_MAX} characters or fewer`
        ),
    description: z
        .string()
        .trim()
        .max(
            GROUP_DESCRIPTION_MAX,
            `Description must be ${GROUP_DESCRIPTION_MAX} characters or fewer`
        ),
})

export type GroupValues = z.infer<typeof groupSchema>
