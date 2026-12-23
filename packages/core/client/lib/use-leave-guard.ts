import { useBlocker } from 'one'

/**
 * Asks before a dirty editor is left: a move inside the app, the browser's Back and Forward, a reload and a closed
 * tab. `isConfirming` is true while a move waits for the answer; `discard` makes the move and `cancel` drops it.
 */
export function useLeaveGuard(isDirty: boolean) {
    const blocker = useBlocker(isDirty)
    return {
        isConfirming: blocker.state === 'blocked',
        cancel: () => blocker.reset?.(),
        discard: () => blocker.proceed?.(),
    }
}
