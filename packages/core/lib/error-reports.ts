import { isUnreached } from '@tinycld/core/lib/errors'
import { log } from '@tinycld/core/lib/logger'
import { type PublicConfig, readPublicConfig } from '@tinycld/core/lib/public-config'
import { endReports, startReports } from '@tinycld/core/lib/sentry'
import { getResolvedAddress, subscribeResolvedAddress } from '@tinycld/core/lib/server-address'
import { wait } from '@tinycld/core/lib/server-fetch'

declare const __DEV__: boolean

// The waits before the app asks again. The last one repeats.
const RETRY_MS = [1_000, 5_000, 15_000, 60_000]

/** Asks until the server answers. Null when `signal` ends it. */
async function untilConfig(origin: string, signal: AbortSignal): Promise<PublicConfig | null> {
    for (let attempt = 0; !signal.aborted; attempt++) {
        try {
            return await readPublicConfig(origin)
        } catch (error) {
            // One line, not one for each attempt. No network is no defect.
            if (attempt === 0 && !isUnreached(error)) log.error('core.public-config', error)
        }
        await wait(RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)] ?? 0, signal)
    }
    return null
}

async function reportTo(origin: string, signal: AbortSignal): Promise<void> {
    const config = await untilConfig(origin, signal)
    if (config === null || signal.aborted) return
    try {
        await startReports(config)
    } catch (error) {
        // The library did not load. The records stay, and the console has this error.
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
