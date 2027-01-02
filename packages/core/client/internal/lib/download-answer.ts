// What a download says about an answer, on web and native.
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'

export const NOT_AVAILABLE = 'This file is not available.'

/** The texts of the server for these are for a developer. */
export const textOfCode = (code: string): string | undefined =>
    ['not_found', 'url_expired', 'invalid_signature'].includes(code) ? NOT_AVAILABLE : undefined

/** With no text of the network client, which can have the address: who has the address can read the file. */
export async function answered<T>(work: () => Promise<T>): Promise<T> {
    try {
        return await work()
    } catch {
        throw cutOff()
    }
}

export const cutOff = () => new ServerUnreachableError('the download got no answer, or was cut')
