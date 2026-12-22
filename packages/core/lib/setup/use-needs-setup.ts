import { useQuery, useQueryClient } from '@tanstack/react-query'
import { currentSession } from '@tinycld/core/lib/session'
import { useServerAddress } from '@tinycld/core/lib/use-server-address'

const setupKey = (address: string | null) => ['setup-required', address]

/**
 * True for a server that has no owner yet. Undefined until the server answers, and also after a check that failed: the
 * sign-in form is then the better guess.
 */
export function useNeedsSetup({ isEnabled = true } = {}): boolean | undefined {
    const address = useServerAddress()
    const { data } = useQuery({
        queryKey: setupKey(address),
        queryFn: async () => (await currentSession()?.auth.config())?.setupRequired ?? false,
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
