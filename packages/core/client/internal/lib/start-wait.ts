import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { create } from '@tinycld/core/client/lib/store'
import { useEffect } from 'react'

/**
 * How long the start of the app waits for the saved order and for the hidden apps. The connection for the records can
 * stay shut while the server answers all else, and then no signal comes for a long time.
 */
export const START_WAIT_MS = 2_000

// One clock for the frame: a part that mounts later must not wait again, and no two parts may disagree
const useStartWaitStore = create(() => ({ isOver: false }))

const endWait = () => useStartWaitStore.setState({ isOver: true })

/** Starts the clock. The frame of the signed-in user uses it one time, and the next user gets a new frame. */
export function useStartWaitClock(): void {
    useEffect(() => {
        const timer = setTimeout(endWait, START_WAIT_MS)
        const endWithProblem = () => {
            if (useConnectionStateStore.getState().state !== 'hidden') endWait()
        }
        endWithProblem()
        const stopFollowing = useConnectionStateStore.subscribe(endWithProblem)
        return () => {
            clearTimeout(timer)
            stopFollowing()
            useStartWaitStore.setState({ isOver: false })
        }
    }, [])
}

/** True when the start need not wait for this read: it ended, or a longer wait has no use. */
export function useIsWaitOver({
    isReady,
    isError,
}: {
    isReady: boolean
    isError: boolean
}): boolean {
    // The whole answer, so that the end of the clock does not render a part of the app that waits no more
    return useStartWaitStore(s => isReady || isError || s.isOver)
}
