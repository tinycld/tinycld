import { newId } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, eq } from '@tanstack/db'
import { isSessionEnd, logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import schema from '@tinycld/core/schema'
import { useCallback } from 'react'

export interface UserPreferenceOptions {
    /**
     * Called when a save fails, in place of the message that `useMutation` shows. The hook still logs the error, and the
     * old value comes back in both cases.
     */
    onSaveError?: (error: Error) => void
}

export interface UserPreferenceStatus {
    /** The read ended: with the row, or with the answer that there is none. */
    isReady: boolean
    /** The read failed. The setter writes nothing until `retry` succeeds. */
    isError: boolean
    /** Reads again after a failure. */
    retry: () => Promise<void>
}

/**
 * One preference of the signed-in user: its value (`defaultValue` until a row loads), a setter, and the status of the
 * read. The setter does nothing before the read is ready. The hook works only below `DataProvider`.
 *
 *     const [view, setView] = useUserPreference('notes', 'view', 'list')
 */
export function useUserPreference<T>(
    app: string,
    key: string,
    defaultValue: T,
    { onSaveError }: UserPreferenceOptions = {}
): readonly [T, (newValue: T) => void, UserPreferenceStatus] {
    const { userId } = useFerrobase()
    const preferences = usePackage('core').collection(schema.user_preferences)
    const {
        data: rows,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useMyLiveQuery(
        (q, me) =>
            q
                .from({ row: preferences })
                .where(({ row }) =>
                    and(eq(row.app, app), eq(row.name, key), eq(row.user, me.userId))
                ),
        { queryKey: ['user-preference', app, key] }
    )
    const isError = isLoadingError || isCrashed
    const isReady = isSettled && !isError && userId !== null

    const { mutate } = useMutation({
        mutationFn: function* (value: T) {
            if (userId === null) return
            // Read here and not in the render: a second save can come before the next render, and the server refuses a
            // second row
            const current = preferences.toArray.find(
                row => row.app === app && row.name === key && row.user === userId
            )
            if (current) {
                yield preferences.update(current.id, draft => {
                    draft.value = value
                })
                return
            }
            yield preferences.insert({ id: newId(), app, name: key, value, user: userId })
        },
        onError: onSaveError
            ? (error: Error) => {
                  if (isSessionEnd(error)) return
                  logFailure('core.user-preference', error, { app, key })
                  onSaveError(error)
              }
            : undefined,
    })

    const setValue = useCallback(
        (value: T) => {
            // Before that, no row in the store does not mean that there is none
            if (isReady) mutate(value)
        },
        [isReady, mutate]
    )

    const retry = useCallback(async () => {
        try {
            // `reload` refuses a collection that crashed. A cleanup ends the crash, and `reload` then starts it again.
            if (preferences.status === 'crashed') await preferences.cleanup({ dependents: true })
            if (query?.status === 'crashed') await query.cleanup()
            await query?.reload()
        } catch (error) {
            logFailure('core.user-preference', error, { app, key })
        }
    }, [preferences, query, app, key])

    const saved = rows?.[0]
    const value = saved ? (saved.value as T) : defaultValue
    return [value, setValue, { isReady, isError, retry }] as const
}
