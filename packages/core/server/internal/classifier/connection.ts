// The key, the endpoint and the pause. The key goes only in the header of a request to the endpoint.

import { config, kv, log, secrets } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { PauseState } from '@tinycld/core/server/internal/classifier/answer'
import { isSafeEndpoint } from '@tinycld/core/server/internal/classifier/endpoint'

const LOG_PERIOD_MS = 60 * 60_000
const PROBLEMS = {
    classifierEndpoint:
        'the setting classifierEndpoint has no effect: it must be an https address with no user name',
    classifierApiKey: 'the secret classifierApiKey cannot be read',
    classifierApiKeyText:
        'the secret classifierApiKey has no effect: it has a character that no key has, such as a line end',
}

/** One line in an hour: each member who opens a screen asks for the state. */
async function logProblem(key: keyof typeof PROBLEMS, details: object = {}) {
    const mark = `classifier-problem:${key}`
    if ((await kv.get(mark)) !== null) return
    if (!(await kv.set(mark, true, { ifAbsent: true, ttl: LOG_PERIOD_MS }))) return
    log.warn('classifier.connection', PROBLEMS[key], details)
}

export async function readEndpoint(): Promise<string | null> {
    const address = config.get('classifierEndpoint')
    if (typeof address === 'string' && isSafeEndpoint(address)) return address
    await logProblem('classifierEndpoint')
    return null
}

/** With another character, `fetch` fails before it sends, and the request would look lost and have a cost. */
const KEY_TEXT = /^[\x21-\x7e]+$/

export async function readKey(): Promise<string | null> {
    try {
        // A key from a file can have a line end
        const key = (await secrets.get('classifierApiKey'))?.trim()
        if (!key) return null
        if (KEY_TEXT.test(key)) return key
        await logProblem('classifierApiKeyText')
        return null
    } catch (error) {
        const problem = kindOfError(error)
        // The caller is a hook or the load of the code, where no secret can be read
        if (problem.code === 'unavailable_here') throw error
        await logProblem('classifierApiKey', problem)
        return null
    }
}

// In `kv` and not in the settings, which an admin can write: only a request that works ends the pause. The value has no
// time to live, so it stays until then.
const PAUSE = 'classifier-pause'
export const readPause = () => kv.get<PauseState>(PAUSE)
export const pause = (state: PauseState) => kv.set(PAUSE, state)
export const endPause = () => kv.delete(PAUSE)

export interface Connection {
    endpoint: string
    key: string
}

/** Null when the classifier cannot be used now. */
export async function connect(): Promise<Connection | null> {
    const [endpoint, key, paused] = [await readEndpoint(), await readKey(), await readPause()]
    return endpoint === null || key === null || paused !== null ? null : { endpoint, key }
}
