import { useQuery } from '@tanstack/react-query'
import type { FileUrl } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'

const MARGIN_MS = 60_000

/** How long a cache may give the URL again, by the clock of the device. A public file has a URL with no end. */
const lifeOf = (data: FileUrl | undefined, gotAt: number) =>
    data?.expiresAt == null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, data.expiresAt - gotAt - MARGIN_MS)

/**
 * The signed URL of a stored file, for a picture or a link. A new one comes before the old one ends. `url` is null while
 * there is none that works, and with no `id`. Call `renew` one time for each `url` that fails to load: the clock of the
 * device can be wrong.
 *
 * Never put the URL in the log, in a persisted store or in a record: who has it can read the file. It works only below
 * `DataProvider`.
 */
export function useFileUrl(id: string | null | undefined) {
    const { fileUrl } = useFiles()
    const { data, dataUpdatedAt, refetch, isError } = useQuery({
        queryKey: ['file-url', id],
        queryFn: () => fileUrl(id ?? ''),
        enabled: Boolean(id),
        staleTime: ({ state }) => lifeOf(state.data, state.dataUpdatedAt),
        refetchInterval: ({ state }) => {
            const life = lifeOf(state.data, state.dataUpdatedAt)
            // Never without a pause, also when the clock of the device is ahead
            return life === Number.POSITIVE_INFINITY ? false : Math.max(life, MARGIN_MS)
        },
    })
    const expiresAt = data?.expiresAt ?? Number.POSITIVE_INFINITY
    // A URL that was old when it came shows only that the clock of the device is ahead: it works
    const isExpired = expiresAt <= Date.now() && expiresAt > dataUpdatedAt
    return { url: data && !isExpired ? data.url : null, renew: () => refetch(), isError }
}
