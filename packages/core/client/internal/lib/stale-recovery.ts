import type { UpdateState } from '@ferrobase/client/updates'
import { createGrowingPause } from '@tinycld/core/client/internal/lib/growing-pause'
import { subscribeStale } from '@tinycld/core/client/internal/lib/stale-signal'
import { currentDb, type Db, reopenStaleDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { AppState } from 'react-native'

const isInFront = () => AppState.currentState !== 'background'

const refusedDb = (): Db | null => {
    const db = currentDb()
    return db?.connection.status() === 'stale' ? db : null
}

/**
 * Brings the connection back after the server refused the version of the app, because such a connection never opens
 * again. `check` asks the server which version it wants, and starts an update that it got. It rejects for no answer.
 *
 * A server can name this version and refuse it all the same. So only the first connection opens at once, and each
 * further one after a longer pause.
 */
export function startStaleRecovery(check: () => Promise<UpdateState>) {
    const pause = createGrowingPause()
    let timer: ReturnType<typeof setTimeout> | undefined
    let isWaitingForFront = false
    let mayReopen = true
    let running: { db: Db; end: Promise<void> } | null = null
    let isStopped = false

    function stopWaiting(): void {
        clearTimeout(timer)
        timer = undefined
        isWaitingForFront = false
    }

    function reset(): void {
        stopWaiting()
        pause.reset()
        mayReopen = true
    }

    function tryNow(): Promise<void> {
        stopWaiting()
        mayReopen = true
        return attempt()
    }

    function tryLater(): void {
        if (timer !== undefined || isWaitingForFront) return
        timer = setTimeout(() => {
            timer = undefined
            if (isInFront()) void tryNow()
            else isWaitingForFront = true
        }, pause.take())
    }

    /** The server names the version that runs. */
    function reopen(): void {
        if (isStopped || refusedDb() === null) return
        if (!mayReopen) {
            tryLater()
            return
        }
        mayReopen = false
        stopWaiting()
        reopenStaleDb()
    }

    function attempt(): Promise<void> {
        const db = refusedDb()
        if (isStopped || db === null) return Promise.resolve()
        if (running?.db !== db) running = { db, end: run(db) }
        return running.end
    }

    async function run(db: Db): Promise<void> {
        const status = await check().then(
            state => state.status,
            () => 'offline' as const
        )
        // Another user or server has a check of its own
        if (running?.db !== db) return
        running = null
        if (isStopped || refusedDb() !== db) return
        if (status === 'current') reopen()
        else if (status === 'offline') tryLater()
    }

    const stopListening = subscribeStale(() => void attempt())
    // Each other `Db` is one of another user or server, or its connection is open
    const stopFollowing = subscribeDb(() => {
        running = null
        reset()
    })
    const appState = AppState.addEventListener('change', () => {
        if (isWaitingForFront && isInFront()) void tryNow()
    })
    // The server can refuse the connection before this starts
    void attempt()

    return {
        /** The user asks for a try. It ends with the check. */
        tryNow: () => {
            pause.reset()
            return tryNow()
        },
        /** The module changed its state to `current`. A check of this module gives its own result. */
        reopen: () => {
            if (running === null) reopen()
        },
        stop: () => {
            isStopped = true
            stopWaiting()
            stopListening()
            stopFollowing()
            appState.remove()
        },
    }
}
