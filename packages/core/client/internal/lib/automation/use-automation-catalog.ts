import { FerrobaseError } from '@ferrobase/client'
import { useQuery } from '@tanstack/react-query'
import { useAutomationCalls } from '@tinycld/core/client/internal/lib/automation/use-automation-calls'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

const TRIES_AGAIN = 3

/** A new try of a refusal gets the same answer. */
const shouldTryAgain = (failures: number, error: Error) =>
    failures < TRIES_AGAIN && !(error instanceof FerrobaseError && error.code === 'rejected')

/**
 * The triggers and actions that the server knows. It is no live value: it is code of the packages, so it changes only
 * with the server. The server refuses a guest, so a guest does not ask.
 */
export function useAutomationCatalog() {
    const calls = useAutomationCalls()
    const { role } = useCurrentRole()
    const { data, isError, refetch } = useQuery({
        queryKey: ['core', 'automation-catalog'],
        queryFn: calls.catalog,
        enabled: role !== null && role !== 'guest',
        retry: shouldTryAgain,
    })
    return { catalog: data, isError: isError && data === undefined, retry: () => void refetch() }
}
