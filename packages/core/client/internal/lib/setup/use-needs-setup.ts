import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { isNoAnswer } from '@tinycld/core/client/lib/auth'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { currentSession } from '@tinycld/core/client/lib/session'

const setupKey = (address: string | null) => ['setup-required', address]

async function readSetupRequired(): Promise<boolean> {
    try {
        return (await currentSession()?.auth.config())?.setupRequired ?? false
    } catch (error) {
        // The log takes a server that does not answer as information, and all else as a defect
        throw isNoAnswer(error) ? new ServerUnreachableError(error) : error
    }
}

/**
 * True for a server that has no owner yet. Undefined until the server answers, and also after a check that failed: the
 * sign-in form is then the better guess.
 */
export function useNeedsSetup({ isEnabled = true } = {}): boolean | undefined {
    const address = useServerAddress()
    const { data } = useQuery({
        queryKey: setupKey(address),
        queryFn: readSetupRequired,
        enabled: isEnabled && address !== null,
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
    })
    return data
}

/** Call the result when the server got its owner. */
export function useSetupDone(): () => void {
    const queryClient = useQueryClient()
    const address = useServerAddress()
    return () => queryClient.setQueryData(setupKey(address), false)
}
