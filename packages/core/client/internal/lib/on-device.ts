import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { UserError } from '@tinycld/core/client/lib/user-error'

/**
 * The message of an error of the device can have the path, which has the name of the file. So the log gets only its code,
 * and the user a text.
 */
export async function onDevice<T>(work: () => T | Promise<T>): Promise<T> {
    try {
        return await work()
    } catch (error) {
        const code = codeOf(error)
        log.error('core.device-file', new Error('the device did not save a file'), { code })
        throw new UserError('The file could not be saved on this device.')
    }
}

export const codeOf = (error: unknown): string =>
    isRecord(error) && typeof error.code === 'string' ? error.code : 'unknown'
