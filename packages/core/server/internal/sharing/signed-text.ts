import type { tokens } from 'ferrobase:server'
import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import type { z } from 'zod'

/** The package's own `tokens` of `ferrobase:server`. */
export interface TokenServer {
    tokens: typeof tokens
}

/**
 * The subject and the data of a signed text of `purpose`. A visitor does not learn why it is refused: each cause gives
 * the same `invalid_token`.
 */
export async function readSigned<Data>(
    { tokens }: TokenServer,
    purpose: string,
    text: string,
    schema: z.ZodType<Data>
): Promise<{ subject: string; data: Data }> {
    const { subject, data } = await tokens.verify(text, { purpose }).catch((error: unknown) => {
        throw isTokenRefusal(error) ? new ShareLinkError('invalid_token') : error
    })
    const parsed = schema.safeParse(data)
    if (!parsed.success) throw new ShareLinkError('invalid_token')
    return { subject, data: parsed.data }
}

const isTokenRefusal = (error: unknown): boolean =>
    error instanceof Error &&
    'code' in error &&
    (error.code === 'invalid_token' || error.code === 'token_expired')
