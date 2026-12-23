// A helper of the tests of hooks against a real server.
import { getConfig, prettyFormat, renderHook } from '@testing-library/react'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { createElement, type ReactNode, useEffect } from 'react'
import { onTestFailed } from 'vitest'

/**
 * Renders a hook below the provider of `db`, as `renderHook` does, and adds `until`.
 *
 * `until` waits for a render whose value passes `check`, which throws as in `waitFor`. It has no limit in time: a slow
 * machine is not a lost answer. An answer that never comes ends the test at its own limit, and the failure then shows the
 * last value. With `cause`, it does that first, outside `act`. Use `waitFor` for calls that the test holds or mocks.
 *
 *     const { until } = renderLiveHook(() => useLabels(), { db })
 *     await until(({ labels }) => expect(labels).toHaveLength(1))
 */
export function renderLiveHook<T, Props>(
    hook: (props: Props) => T,
    { db, initialProps }: { db: Db; initialProps?: Props }
) {
    let latest: T
    let onRender = () => {}
    const view = renderHook(
        (props: Props) => {
            const value = hook(props)
            useEffect(() => {
                latest = value
                onRender()
            })
            return value
        },
        {
            initialProps,
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(DbProvider, { db }, children),
        }
    )

    function nextPass(check: (value: T) => void) {
        return new Promise<void>((resolve, reject) => {
            let refusal: unknown
            let isWaiting = true
            onRender = () => {
                if (!isWaiting) return
                try {
                    check(latest)
                } catch (error) {
                    refusal = error
                    return
                }
                isWaiting = false
                resolve()
            }
            onTestFailed(() => {
                if (!isWaiting) return
                isWaiting = false
                const last = prettyFormat.format(latest, { maxDepth: 4, printFunctionName: false })
                const message = `The hook never gave the value that the test waits for. The last value:\n${last}`
                const error = new Error(message, { cause: refusal })
                // Ends the wait, so that `asyncWrapper` puts its setting back for the next test
                reject(error)
                throw error
            })
            onRender()
        })
    }

    const until = (check: (value: T) => void, cause?: () => Promise<unknown>): Promise<void> =>
        // As `waitFor` does it: these renders come from the server, and not from `act`
        getConfig().asyncWrapper(async () => {
            await cause?.()
            await nextPass(check)
        })
    return { ...view, until }
}
