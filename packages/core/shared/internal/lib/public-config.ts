import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/**
 * An address that the app can open for a user. A pattern and not `URL`, whose parser on native accepts wrong texts. It
 * refuses each other scheme, a user name before the host (it can look like the host), and a host that is not ASCII or is
 * an IPv6 address. A name with other letters has an ASCII form (`xn--…`).
 */
export const httpsAddressSchema = z
    .string()
    .regex(/^https:\/\/[a-z0-9][a-z0-9.-]*(?::\d+)?(?:[/?#]\S*)?$/i)

// The app opens this value, so it checks it again. A wrong one must not stop the other values.
const linkSchema = httpsAddressSchema.nullable().catch(null)

export const publicConfigSchema = z.object({
    product: z.literal('tinycld'),
    /** Null when the operator wants no error reports. */
    sentryDsn: z.string().nullable(),
    environment: z.string(),
    /** Null when the operator gave no correct address: the app then opens the one of TinyCld. */
    privacyUrl: linkSchema,
    /** As `privacyUrl`. */
    sourceUrl: linkSchema,
    org: z.object({
        /** Null when nobody chose a name. */
        name: z.string().nullable(),
        /** A path of the server. The client puts the address before it that it uses for this server. */
        logoUrl: z.string().nullable(),
        /** The crop of the logo, for `parseCrop`. */
        logoCrop: z.string().nullable(),
    }),
})

/** What a server tells each visitor about itself. */
export type PublicConfig = z.infer<typeof publicConfigSchema>
