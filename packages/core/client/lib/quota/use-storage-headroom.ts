import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { useCallback } from 'react'

const HEADROOM_KEY = ['core', 'storage-headroom']

/**
 * The bytes that the signed-in user can still store. `availableBytes` is null with no limit, and also while the value is
 * not known or cannot be read: a failed read must never stop an upload, because the server refuses a file that does not
 * fit.
 *
 * The value is for files that have an owner. Do not use it for a shared file with no owner: only the limit of the
 * organization counts such a file, and the value can be that of the user.
 *
 * The value is not live. It is old after each write of files: call `refresh()` when an upload or a batch of uploads ends,
 * after a delete of files, and after a write that was refused with `storage_full`. Call it also after a refusal of
 * `uploadRefusal`: such a refusal sends no request, so nothing else tells that there is space again. It works only below
 * `DataProvider`.
 *
 *     const { availableBytes, refresh } = useStorageHeadroom()
 *     const refusal = uploadRefusal(file.size, { availableBytes, maxFileBytes: null })
 */
export function useStorageHeadroom() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const queryClient = useQueryClient()
    const { data, isError, refetch } = useQuery({
        queryKey: HEADROOM_KEY,
        queryFn: () => connection.call('core.storageHeadroom', null),
    })
    const refresh = useCallback(() => {
        // During the first read, `refetch` alone joins that read, which can have the value from before the write
        void queryClient.cancelQueries({ queryKey: HEADROOM_KEY }).then(() => refetch())
    }, [queryClient, refetch])
    // After a failed read the data is that of an older read, which can refuse a file that now fits
    const availableBytes = !isError && data?.limited ? data.availableBytes : null
    return { availableBytes, refresh }
}
