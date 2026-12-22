import { isUnreachedStatus, ServerUnreachableError } from '@tinycld/core/lib/server-fetch'
import { z } from 'zod'

const publicConfigSchema = z.object({
    product: z.literal('tinycld'),
    /** Null when the operator wants no error reports. */
    sentryDsn: z.string().nullable(),
    environment: z.string(),
})

/** What a server tells each visitor about itself. */
export type PublicConfig = z.infer<typeof publicConfigSchema>

/** Asks the server at `origin`. It works with no user, so it is not the `fetch` of the session. */
export async function readPublicConfig(origin: string): Promise<PublicConfig> {
    const response = await fetch(`${origin}/api/core/public-config`, { credentials: 'omit' }).catch(
        (error: unknown) => {
            throw new ServerUnreachableError(error)
        }
    )
    if (isUnreachedStatus(response.status)) throw new ServerUnreachableError(response.status)
    if (!response.ok) throw new Error(`The public config answered ${response.status}`)
    return publicConfigSchema.parse(await response.json())
}
