import { onTestFailed } from 'vitest'

// Before a test can replace it with a fake one
const { setTimeout: startTimer } = globalThis

/**
 * Waits until `check` passes, and gives its result. A check that throws or rejects runs again, as in `vi.waitFor`. The
 * wait has no limit in time: a slow machine is not a lost answer. An answer that never comes ends the test at its own
 * limit, and the failure then shows the last refusal of the check. It does not move fake timers. For the value of a hook,
 * use `renderLiveHook`.
 *
 *     await untilPasses(() => expect(session.problem).toBe('storage'))
 */
export async function untilPasses<T>(check: () => T | Promise<T>): Promise<T> {
    let refusal: unknown = new Error('The check that the test waits for never ended')
    let isWaiting = true
    let hasFailed = false
    onTestFailed(() => {
        hasFailed = true
        if (isWaiting) throw refusal
    })
    while (!hasFailed) {
        try {
            const result = await check()
            isWaiting = false
            return result
        } catch (error) {
            refusal = error
        }
        await new Promise<void>(resolve => startTimer(resolve, 20))
    }
    throw refusal
}
