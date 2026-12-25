import type { Auth } from '@ferrobase/client/auth'
import {
    onBeforeSignOut,
    runSignOutSteps,
    SIGN_OUT_STEP_MS,
} from '@tinycld/core/client/internal/lib/sign-out-steps'
import { expect, onTestFinished, test, vi } from 'vitest'

const URL = 'https://a.example'
const auth = {} as Auth

test('each step gets the session that ends', async () => {
    const step = vi.fn(async () => {})
    onTestFinished(onBeforeSignOut(step))
    await runSignOutSteps(auth, URL)
    expect(step).toHaveBeenCalledExactlyOnceWith(auth, URL)
})

test('a step with no answer does not hold the sign-out longer than its limit', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    onTestFinished(onBeforeSignOut(() => new Promise(() => {})))
    const ended = vi.fn()
    void runSignOutSteps(auth, URL).then(ended)
    await vi.advanceTimersByTimeAsync(SIGN_OUT_STEP_MS - 1)
    expect(ended).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalledOnce()
})

test('a step that fails stops neither the others nor the sign-out, and its text is not in the log', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const other = vi.fn(async () => {})
    onTestFinished(
        onBeforeSignOut(() => {
            throw new Error('the token abc is wrong')
        })
    )
    onTestFinished(onBeforeSignOut(other))
    await runSignOutSteps(auth, URL)
    expect(other).toHaveBeenCalledOnce()
    expect(logged).toHaveBeenCalledOnce()
    expect(JSON.stringify(logged.mock.calls)).not.toContain('abc')
})
