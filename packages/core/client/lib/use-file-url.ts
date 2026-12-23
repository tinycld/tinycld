import { useQuery } from '@tanstack/react-query'
import type { FileUrl } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { useRef } from 'react'

const MARGIN_MS = 60_000

/** How long a cache may give the URL again, by the clock of the device. A public file has a URL with no end. */
const lifeOf = (data: FileUrl | undefined, gotAt: number) =>
    data?.expiresAt == null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, data.expiresAt - gotAt - MARGIN_MS)

/**
 * The signed URL of a stored file, for a picture or a link. A new one comes before the old one ends. `url` is null while
 * there is none that works, and with no `id`. Call `renew` for each `url` that fails to load, because the clock of the
 * device can be wrong: `Image` does it with `onError={renew}`. A file that never loads fails at each new URL too, so
 * `renew` asks for one new URL and then does nothing for a minute.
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

    const renewed = useRef({ id, at: Number.NEGATIVE_INFINITY })
    const renew = () => {
        const last = renewed.current
        if (last.id === id && Date.now() - last.at < MARGIN_MS) return
        renewed.current = { id, at: Date.now() }
        // Each place that shows the file calls this, and one request is enough for all of them
        refetch({ cancelRefetch: false })
    }
    return { url: data && !isExpired ? data.url : null, renew, isError }
}
