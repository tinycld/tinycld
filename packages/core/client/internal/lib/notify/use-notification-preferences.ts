import { newId } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, eq } from '@tanstack/db'
import { hasCode, isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import schema from '@tinycld/core/schema'
import { offName, SWITCHES_APP } from '@tinycld/core/shared/internal/lib/notify/switches'
import { useMemo } from 'react'

/** The row is there already: another tab switched the same type off. */
const isTaken = hasCode('conflict')

const OFF = offName('')

/**
 * The types of notifications that the signed-in user switched off, live, and the change of one. Each type has a row of
 * its own, so two fast changes of two types cannot undo each other.
 */
export function useNotificationPreferences() {
    const { userId } = useFerrobase()
    const preferences = usePackage('core').collection(schema.user_preferences)
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useMyLiveQuery(
        (q, me) =>
            q
                .from({ row: preferences })
                .where(({ row }) => and(eq(row.app, SWITCHES_APP), eq(row.user, me.userId))),
        { queryKey: ['notification-switches'] }
    )
    const offTypes: ReadonlySet<string> = useMemo(() => {
        const names = data?.map(({ name }) => name).filter(name => name.startsWith(OFF))
        return new Set(names?.map(name => name.slice(OFF.length)))
    }, [data])
    const isError = isLoadingError || isCrashed
    const isReady = isSettled && !isError && userId !== null

    const { mutate } = useMutation({
        mutationKey: ['core', 'notification-switches'],
        mutationFn: async ({ type, isOn }: { type: string; isOn: boolean }) => {
            if (userId === null) return
            const place = { app: SWITCHES_APP, name: offName(type), user: userId }
            // Read here and not in the render: a second change can come before the next render
            const row = preferences.toArray.find(
                ({ app, name, user }) =>
                    app === place.app && name === place.name && user === place.user
            )
            if (isOn) {
                if (row) await saved(preferences.delete(row.id), isGone)
                return
            }
            if (!row) {
                await saved(preferences.insert({ id: newId(), ...place, value: true }), isTaken)
            }
        },
    })
    const setTypeOn = (type: string, isOn: boolean): void => {
        // Before that, no row in the store does not mean that there is none
        if (isReady) mutate({ type, isOn })
    }
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(preferences, query)
        } catch (error) {
            logFailure('core.notification-switches', error)
        }
    }
    return { offTypes, isReady, isError, retry, setTypeOn }
}
