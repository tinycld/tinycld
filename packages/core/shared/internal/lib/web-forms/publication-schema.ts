import { embedOriginsSchema } from '@tinycld/core/shared/lib/embed-origins'
import { z } from 'zod'

const wholeNumber = (min: number, max: number) => {
    const message = `Give a whole number from ${min} to ${max}`
    return z.number().int(message).min(min, message).max(max, message)
}

// The form and the hooks of the server have these rules, and show the same text
export const publicationSchema = z.object({
    enabled: z.boolean(),
    allowedDomains: embedOriginsSchema,
    requirePow: z.boolean(),
    confirmation: z.string().trim().min(1, 'Write a message').max(4000, 'At most 4000 characters'),
    retentionDays: wholeNumber(1, 3650),
    maxUploadMb: wholeNumber(1, 100),
})

export type PublicationValues = z.infer<typeof publicationSchema>

export const PUBLICATION_DEFAULTS: PublicationValues = {
    enabled: false,
    allowedDomains: '',
    requirePow: false,
    confirmation: 'Thank you. We received your submission.',
    retentionDays: 90,
    maxUploadMb: 25,
}
