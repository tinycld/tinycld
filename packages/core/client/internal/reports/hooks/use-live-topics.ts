import { useFerrobase } from '@ferrobase/client/react'
import { focusManager } from '@tanstack/react-query'
import { log } from '@tinycld/core/client/lib/logger'
import { useEffect, useEffectEvent, useRef } from 'react'
import { createRerunScheduler, RERUN_DELAY_MS, type RerunScheduler } from '../lib/rerun-scheduler'

/** The server takes at most 64 names in one watch. */
const MOST_NAMES = 64

// While a report is on screen it runs again when a commit changes a collection that its run read, and when the app
// returns to the foreground. A `manual` result names no collection: it shows the band with Refresh. A run writes to no
// collection, so it cannot start the next one. Subscriptions are external systems, which is what an effect is for.
export function useLiveTopics(collections: readonly string[], rerun: () => Promise<void>) {
    const { connection } = useFerrobase()
    const onRerun = useEffectEvent(rerun)
    const scheduler = useRef<RerunScheduler | null>(null)
    useEffect(() => {
        const made = createRerunScheduler({
            delayMs: RERUN_DELAY_MS,
            run: () => onRerun(),
            onError: error => log.error('reports.live', error),
        })
        scheduler.current = made
        const unsubscribe = focusManager.subscribe(isFocused => {
            if (isFocused) made.signal()
        })
        return () => {
            unsubscribe()
            made.dispose()
        }
    }, [])
    // As text, so that the same names in a new array keep their watch
    const names = collections.join(' ')
    useEffect(() => {
        const all = names === '' ? [] : names.split(' ')
        const stops: (() => void)[] = []
        for (let at = 0; at < all.length; at += MOST_NAMES) {
            const stop = connection.watch(all.slice(at, at + MOST_NAMES), {
                onChange: () => scheduler.current?.signal(),
                // The other names stay watched
                onRefused: refused => log.warn('reports.live', 'not watched', { refused }),
                onError: error => log.warn('reports.live', 'the watch ended', { code: error.code }),
            })
            stops.push(stop)
        }
        return () => {
            for (const stop of stops) stop()
        }
    }, [connection, names])
}
