import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FileUrl } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'

const MARGIN_MS = 60_000

/** How long a cache may give the URL again, by the clock of the device. A public file has a URL with no end. */
const lifeOf = (data: FileUrl | undefined, gotAt: number) =>
    data?.expiresAt == null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, data.expiresAt - gotAt - MARGIN_MS)

/**
 * The time of the last renewal of each file. Not in the hook: a list that scrolls mounts a broken picture again and
 * again, and each mount would ask for one more URL. Each user has a query client, so nothing stays for the next one.
 */
const renewals = new WeakMap<QueryClient, Map<string, number>>()

const wasJustRenewed = (queryClient: QueryClient, id: string): boolean =>
    Date.now() - (renewals.get(queryClient)?.get(id) ?? Number.NEGATIVE_INFINITY) < MARGIN_MS

function noteRenewal(queryClient: QueryClient, id: string): void {
    const times = renewals.get(queryClient) ?? new Map<string, number>()
    renewals.set(queryClient, times.set(id, Date.now()))
}

/**
 * The signed URL of a stored file, for a picture or a link. A new one comes before the old one ends. `url` is null while
 * there is none that works, and with no `id`. Call `renew` for each `url` that fails to load, because the clock of the
 * device can be wrong: `Image` does it with `onError={renew}`. A file that never loads fails at each new URL too, so
 * `renew` gets one new URL and then does nothing for a minute. The minute is that of the file: all the places that show it
 * share it, also one that mounts later. It gives the URL that came, or null when none came or when it did not ask.
 *
 * `isPaused` is true while the request waits for the network. It goes on by itself, and until then `renew` gives no answer.
 *
 * Never put the URL in the log, in a persisted store or in a record: who has it can read the file. It works only below
 * `DataProvider`.
 */
export function useFileUrl(id: string | null | undefined) {
    const { fileUrl } = useFiles()
    const queryClient = useQueryClient()
    const { data, dataUpdatedAt, refetch, isError, isPaused } = useQuery({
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

    const renew = async (): Promise<string | null> => {
        // With no URL at all, no place can fail and ask again and again, so the limit is only for the ones that come
        if (!id || (data !== undefined && wasJustRenewed(queryClient, id))) return null
        // A request that runs already gives a new URL
        const renewed = await refetch({ cancelRefetch: false })
        // After a failure, the data is still the old URL
        if (renewed.data === undefined || renewed.isError) return null
        // Only now: a request that failed gave nothing, and the next press of the user must ask again
        noteRenewal(queryClient, id)
        return renewed.data.url
    }
    return { url: data && !isExpired ? data.url : null, renew, isError, isPaused }
}
