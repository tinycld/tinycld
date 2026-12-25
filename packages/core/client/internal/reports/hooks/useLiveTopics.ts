import { focusManager } from '@tanstack/react-query'
import { log } from '@tinycld/core/client/lib/logger'
import { useEffect, useEffectEvent } from 'react'
import { createRerunScheduler, RERUN_DELAY_MS } from '../lib/rerun-scheduler'

// While a report is on screen it runs again when the app returns to the foreground. A result lists the collections that
// its run read, but the client has no signal for a change of them yet (gap G64), so a `manual` result shows the band with
// Refresh. A subscription is an external system, which is what an effect is for.
export function useLiveTopics(_collections: readonly string[], rerun: () => Promise<void>) {
    const onRerun = useEffectEvent(rerun)
    useEffect(() => {
        const scheduler = createRerunScheduler({
            delayMs: RERUN_DELAY_MS,
            run: () => onRerun(),
            onError: error => log.error('reports.live', error),
        })
        const unsubscribe = focusManager.subscribe(isFocused => {
            if (isFocused) scheduler.signal()
        })
        return () => {
            unsubscribe()
            scheduler.dispose()
        }
    }, [])
}
