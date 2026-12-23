import { skipToken, useQuery } from '@tanstack/react-query'
import { readPublicConfig } from '@tinycld/core/client/internal/lib/public-config'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'

const QUERY = 'core.public-config'

/**
 * What the current server tells each visitor about itself. It works with no session. All screens share one answer, also
 * after a change of the user, until the next load of the app or `refreshPublicConfig`.
 */
export function usePublicConfig() {
    const address = useServerAddress()
    const { data: config, isPending } = useQuery(
        {
            // The address, so that no value of the last server shows after a change of the server
            queryKey: [QUERY, address],
            queryFn: address === null ? skipToken : () => readPublicConfig(address),
            staleTime: Number.POSITIVE_INFINITY,
        },
        // Not the client of the context: that of a signed-in user is another one than that of the sign-in page. Two
        // answers would then be two requests, and a save in the settings would leave the old name on the sign-in page.
        publicQueryClient
    )
    return { address, config, isPending: isPending && address !== null }
}

/**
 * Asks the server again. Call it after a change of a public value, such as the name of the organization. The
 * `invalidateQueries` of `useQueryClient()` does not reach this answer.
 */
export async function refreshPublicConfig(): Promise<void> {
    // An older request can still have the old value, and with no data yet `invalidateQueries` would wait for that one
    await publicQueryClient.cancelQueries({ queryKey: [QUERY] })
    await publicQueryClient.invalidateQueries({ queryKey: [QUERY] })
}
