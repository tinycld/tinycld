import type { Auth } from '@ferrobase/client/auth'
import { log } from '@tinycld/core/client/lib/logger'

// G129: when Ferrobase ends a push device with its session, this file goes away, with its call in `lib/session` and
// `removeAtSignOut` of `notify/saved-device`.

/** How long the sign-out waits for its steps. With no network, the user must still get out. */
export const SIGN_OUT_STEP_MS = 3_000

type SignOutStep = (auth: Auth, url: string) => Promise<void>

const steps = new Set<SignOutStep>()

/**
 * Runs `step` before a session of this device ends, while the server still knows the session. It runs for a sign-out
 * and for a server that leaves the list, and not when the server ended the session. The result takes the step away.
 */
export function onBeforeSignOut(step: SignOutStep): () => void {
    steps.add(step)
    return () => {
        steps.delete(step)
    }
}

export const hasSignOutSteps = (): boolean => steps.size > 0

/** Never rejects, and ends after `SIGN_OUT_STEP_MS` at the latest. */
export async function runSignOutSteps(auth: Auth, url: string): Promise<void> {
    const run = async (step: SignOutStep) => {
        try {
            await step(auth, url)
        } catch (error) {
            // Only the name and the code: the message can have a value of the request in it
            const { name, code } = error as { name?: string; code?: string }
            log.warn('core.session.before-sign-out', 'a step before the sign-out failed', {
                name,
                code,
            })
        }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>(resolve => {
        timer = setTimeout(resolve, SIGN_OUT_STEP_MS)
    })
    await Promise.race([Promise.all([...steps].map(run)), limit])
    clearTimeout(timer)
}
