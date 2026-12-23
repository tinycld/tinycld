import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq, isNull } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { explained } from '@tinycld/core/client/internal/lib/refusals'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import schema from '@tinycld/core/schema'
import type { StorageLimitValues } from '@tinycld/core/shared/internal/lib/quota/storage-form'
import {
    isStorageLimit,
    STORAGE_LIMIT,
} from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { sumBytes, usersByUse } from '@tinycld/core/shared/internal/lib/quota/storage-use'

const useSettings = () => usePackage('core').collection(schema.settings)
const useCounters = () => usePackage('core').collection(schema.storage_usage)

/**
 * The limit of each user in bytes, 0 is "no limit". `rowId` is undefined until somebody sets the first limit. With
 * `isInvalid`, the row holds something else, and `limit` is 0.
 */
export function useStorageLimit() {
    const settings = useSettings()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['storage-limit'],
        query: q =>
            q
                .from({ row: settings })
                .where(({ row }) =>
                    and(eq(row.app, STORAGE_LIMIT.app), eq(row.name, STORAGE_LIMIT.name))
                ),
    })
    const row = data?.[0]
    const stored = row === undefined ? 0 : row.value
    // Only a write with no hook can store such a value, and the server then refuses each write that needs the limit
    const isInvalid = !isStorageLimit(stored)
    const limit = isInvalid ? 0 : stored
    return { rowId: row?.id, limit, isInvalid, isReady, isError: isLoadingError || isCrashed }
}

/** The users who are not deleted, with the bytes of each one in all packages. */
export function useUseByUser() {
    const users = useUsers()
    const counters = useCounters()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['storage-use-by-user'],
        query: q =>
            q
                .from({ user: users })
                .where(({ user }) => eq(user.deleted, false))
                .select(({ user }) => ({
                    id: user.id,
                    name: user.name,
                    email: user.email,
                    disabled: user.disabled,
                    usage: materialize(
                        q
                            .from({ counter: counters })
                            .where(({ counter }) => eq(counter.user, user.id))
                            .select(({ counter }) => ({ id: counter.id, bytes: counter.bytes }))
                    ),
                })),
    })
    return { users: usersByUse(data ?? []), isReady, isError: isLoadingError || isCrashed }
}

export type UserUse = ReturnType<typeof useUseByUser>['users'][number]

/** The bytes of the organization. Not the sum of the users: a total also counts shared data and the data of who left. */
export function useTotalUse() {
    const counters = useCounters()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['storage-total'],
        query: q => q.from({ counter: counters }).where(({ counter }) => isNull(counter.user)),
    })
    return { bytes: sumBytes(data ?? []), isReady, isError: isLoadingError || isCrashed }
}

const TEXTS = {
    rule_denied: 'You cannot change the storage limit.',
    // Two admins set the first limit at the same moment
    conflict: 'Another person set the limit at the same time. Try again.',
}

/** Saves the limit, in bytes. `form` gets the errors. */
export function useSaveStorageLimit(
    rowId: string | undefined,
    form: FormErrorHandler<StorageLimitValues>
) {
    const settings = useSettings()
    return useMutation({
        mutationFn: function* (value: number) {
            yield rowId === undefined
                ? settings.insert({ id: newId(), ...STORAGE_LIMIT, value })
                : settings.update(rowId, draft => {
                      draft.value = value
                  })
        },
        onError: error =>
            handleMutationErrorsWithForm({
                ...form,
                operation: 'storage.limit',
                rootMessage: true,
            })(explained(error, TEXTS)),
    })
}
