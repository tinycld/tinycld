import { isUnreachedStatus, ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { z } from 'zod'

const publicConfigSchema = z.object({
    product: z.literal('tinycld'),
    /** Null when the operator wants no error reports. */
    sentryDsn: z.string().nullable(),
    environment: z.string(),
})

/** What a server tells each visitor about itself. */
export type PublicConfig = z.infer<typeof publicConfigSchema>

/** The server refused for now: it is busy, or it has a failure. The same request can work later. */
export class PublicConfigBusyError extends Error {
    override name = 'PublicConfigBusyError'
}

const unreached = (error: unknown): never => {
    throw new ServerUnreachableError(error)
}

/** Asks the server at `origin`. It works with no user, so it is not the `fetch` of the session. */
export async function readPublicConfig(origin: string): Promise<PublicConfig> {
    const url = `${origin}/api/core/public-config`
    const response = await fetch(url, { credentials: 'omit' }).catch(unreached)
    const { status } = response
    if (isUnreachedStatus(status)) throw new ServerUnreachableError(status)
    if (status === 404) throw new Error('The server has no public config')
    if (!response.ok) throw new PublicConfigBusyError(`The public config answered ${status}`)
    return publicConfigSchema.parse(JSON.parse(await response.text().catch(unreached)))
}
