import {
    PublicConfigBusyError,
    readPublicConfig,
} from '@tinycld/core/client/internal/lib/public-config'
import { isUnreached } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { endReports, startReports } from '@tinycld/core/client/lib/sentry'
import {
    getResolvedAddress,
    subscribeResolvedAddress,
} from '@tinycld/core/client/lib/server-address'
import { wait } from '@tinycld/core/client/lib/server-fetch'
import type { PublicConfig } from '@tinycld/core/shared/internal/lib/public-config'

declare const __DEV__: boolean

// The waits before the app asks again. The last one repeats.
const RETRY_MS = [1_000, 5_000, 15_000, 60_000]
const BUSY_RETRY_MS = 60_000

/** The wait before the next attempt, or null when each answer would be the same. */
function waitAfter(error: unknown, attempt: number): number | null {
    if (error instanceof PublicConfigBusyError) return BUSY_RETRY_MS
    if (!isUnreached(error)) return null
    return RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)] ?? BUSY_RETRY_MS
}

/**
 * Asks until the server answers. Null when `signal` ends it, or when the server has no such route or gives an answer of
 * another kind. The next load of the page, or a change of the server, then asks again.
 */
async function untilConfig(origin: string, signal: AbortSignal): Promise<PublicConfig | null> {
    let isLogged = false
    for (let attempt = 0; !signal.aborted; attempt++) {
        try {
            return await readPublicConfig(origin)
        } catch (error) {
            // One line, not one for each attempt. No network is no defect.
            if (!isLogged && !isUnreached(error)) {
                isLogged = true
                log.error('core.public-config', error)
            }
            const pause = waitAfter(error, attempt)
            if (pause === null) return null
            await wait(pause, signal)
        }
    }
    return null
}

async function reportTo(origin: string, signal: AbortSignal): Promise<void> {
    const config = await untilConfig(origin, signal)
    if (config === null || signal.aborted) return
    try {
        await startReports(config)
    } catch (error) {
        // The library did not load. The records stay, and the console has this error and the later ones. Nothing asks
        // for the library again before the next load of the page or a change of the server.
        log.error('core.error-reports', error)
    }
}

/**
 * Asks the server after the first paint where the errors of the app go, and starts the reports. It follows the server of
 * the native app. The log keeps its last records until the answer. Gives the function that ends it. For the root layout.
 */
export function startErrorReports(): () => void {
    if (__DEV__) return () => {}
    let asking = new AbortController()
    let unsubscribe = () => {}

    function follow(): void {
        const origin = getResolvedAddress()
        if (origin !== null) void reportTo(origin, asking.signal)
    }

    function change(): void {
        asking.abort()
        asking = new AbortController()
        void endReports()
        follow()
    }

    const frame = requestAnimationFrame(() => {
        // The frame is painted after this function, and before the next task
        setTimeout(() => {
            if (asking.signal.aborted) return
            unsubscribe = subscribeResolvedAddress(change)
            follow()
        }, 0)
    })
    return () => {
        cancelAnimationFrame(frame)
        unsubscribe()
        asking.abort()
    }
}
