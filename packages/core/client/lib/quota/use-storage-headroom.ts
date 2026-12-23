import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { useCallback } from 'react'

const HEADROOM_KEY = ['core', 'storage-headroom']

/**
 * The bytes that the signed-in user can still store. `availableBytes` is null with no limit, and also while the value is
 * not known or cannot be read: a failed read must never stop an upload, because the server refuses a file that does not
 * fit.
 *
 * The value is not live. It is old after each write of files: call `refresh()` when an upload or a batch of uploads ends,
 * after a delete of files, and after a write that was refused with `storage_full`. It works only below `DataProvider`.
 *
 *     const { availableBytes, refresh } = useStorageHeadroom()
 *     const refusal = uploadRefusal(file.size, { availableBytes, maxFileBytes: null })
 */
export function useStorageHeadroom() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const { data, isError, refetch } = useQuery({
        queryKey: HEADROOM_KEY,
        queryFn: () => connection.call('core.storageHeadroom', null),
    })
    const refresh = useCallback(() => void refetch(), [refetch])
    // After a failed read the data is that of an older read, which can refuse a file that now fits
    const availableBytes = !isError && data?.limited ? data.availableBytes : null
    return { availableBytes, refresh }
}
