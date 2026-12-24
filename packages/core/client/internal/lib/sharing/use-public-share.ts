import { useQuery } from '@tanstack/react-query'
import {
    PublicShareError,
    type PublicShareMetadata,
    publicShareMetadataSchema,
} from '@tinycld/core/client/components/public-share/types'
import { downloadFromUrl } from '@tinycld/core/client/file-viewer/download'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { nextReadIn } from '@tinycld/core/client/internal/lib/sharing/next-read'
import {
    answerOrRefusal,
    endSession,
} from '@tinycld/core/client/internal/lib/sharing/share-request'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useId } from 'react'

export interface PublicShareOptions {
    /**
     * Names the share. The first part is the name of the query, which goes into the log: `['widgets.share', token]`. The
     * answer stays in the memory for one minute after the page.
     */
    queryKey: readonly [string, ...unknown[]]
    /**
     * Asks the server what the page shows, with `request` of `useShareSession`. Let its `PublicShareError` through: with a
     * new one, the session and the name of the file stay in the memory for a minute after the page.
     */
    fetchMetadata: () => Promise<PublicShareMetadata>
    /** Asks for the address of one download. The server counts it then, so it runs only after a press. */
    fetchDownloadUrl: () => Promise<string>
}

/** A focus comes with each change of the tab, and a page that just read the link does not read it again. */
const FRESH_MS = 5_000

/**
 * What the page of a share shows now. It reads the link again, so a link that was closed takes the file away. Another link
 * needs a new mount: see `PublicShareLayout`.
 */
export function usePublicShare({ queryKey, fetchMetadata, fetchDownloadUrl }: PublicShareOptions) {
    const page = useId()
    const server = useServerAddress() ?? ''
    const { data, error, refetch } = useQuery(
        {
            queryKey,
            queryFn: async () => {
                const answer = await answerOrRefusal(queryKey[0], async () =>
                    publicShareMetadataSchema.parse(await fetchMetadata())
                )
                if (answer.refusal) endSession(answer.refusal)
                return answer
            },
            staleTime: ({ state }) => (state.data?.refusal ? Number.POSITIVE_INFINITY : FRESH_MS),
            refetchInterval: ({ state }) => {
                if (!state.data?.value) return false
                const lastRead = Math.max(state.dataUpdatedAt, state.errorUpdatedAt)
                return nextReadIn({ now: Date.now(), lastRead, ...state.data.value })
            },
            gcTime: 60_000,
            // Offline, the default waits with no end
            networkMode: 'always',
            retry: false,
            retryOnMount: false,
        },
        // As for the session: nothing of a link goes to the client of a signed-in user
        publicQueryClient
    )
    // The server gives a path, because it does not know the address that this client uses
    const fullUrl = (url: string) => (url.startsWith('/') ? `${server}${url}` : url)

    const renewUrl = async () => {
        const { data: next } = await refetch()
        return next?.value ? fullUrl(next.value.fileUrl) : null
    }

    const askForDownload = async () => {
        try {
            return fullUrl(await fetchDownloadUrl())
        } catch (error) {
            if (!(error instanceof PublicShareError)) throw error
            // The page then shows what happened to the link
            void refetch()
            throw new UserError('This link does not open the file any more.')
        }
    }

    const metadata = data?.value ?? null
    const source = metadata && sourceOf(page, metadata, fullUrl(metadata.fileUrl), renewUrl)
    return {
        metadata,
        source,
        refusal: data?.refusal ?? null,
        /** The last read failed. The page can still have what an earlier one gave. */
        error,
        retry: () => void refetch(),
        download: async () => {
            if (metadata === null) return
            await downloadFromUrl(askForDownload, metadata.name, metadata.mimeType)
        },
    }
}

const sourceOf = (
    page: string,
    { name, mimeType, size, updated }: PublicShareMetadata,
    url: string,
    renewUrl: () => Promise<string | null>
): FilePreviewSource => ({
    // Each answer has a new address, so the address does not name the file. Two links can have files of the same size, so
    // the page is in it. Not the token: the id goes into stores and keys
    fileId: `share ${page} ${updated ?? ''} ${size}`,
    displayName: name,
    mimeType,
    size,
    url,
    renewUrl,
})
