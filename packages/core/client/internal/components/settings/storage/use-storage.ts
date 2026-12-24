import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq, isNull } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { explained } from '@tinycld/core/client/internal/lib/refusals'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import schema from '@tinycld/core/schema'
import type { StorageLimitValues } from '@tinycld/core/shared/internal/lib/quota/storage-form'
import {
    isStorageLimit,
    STORAGE_LIMIT,
} from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { sumBytes } from '@tinycld/core/shared/internal/lib/quota/storage-use'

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

/**
 * The bytes of the organization. Not the sum of the users: a total also counts shared data and the data of who left.
 * `totals` is another text after each change of the total of a package, and undefined until the first one is there.
 */
export function useTotalUse() {
    const counters = useCounters()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['storage-total'],
        query: q => q.from({ counter: counters }).where(({ counter }) => isNull(counter.user)),
    })
    const rows = data ?? []
    const totals = rows
        .map(row => `${row.package} ${row.bytes}`)
        .sort()
        .join('\n')
    return {
        bytes: sumBytes(rows),
        totals: isReady ? totals : undefined,
        isReady,
        isError: isLoadingError || isCrashed,
    }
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
