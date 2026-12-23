import { tokens } from 'ferrobase:server'

/** The codes with which `tokens.verify` refuses the text of a visitor. */
const REFUSED = ['invalid_token', 'token_expired']

/**
 * What a signed token of `purpose` for this publication holds, or null when the text is no such token or has ended. Any
 * holder can read the data of a token: it is signed, not secret.
 */
export async function readToken<T>(
    text: string,
    purpose: string,
    publication: string
): Promise<T | null> {
    try {
        const { subject, data } = await tokens.verify<T>(text, { purpose })
        return subject === publication ? data : null
    } catch (error) {
        // Another error is a fault of the server, such as a server with no key
        if (REFUSED.includes((error as { code?: string }).code ?? '')) return null
        throw error
    }
}
