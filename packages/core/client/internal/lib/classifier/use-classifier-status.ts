import { type Connection, FerrobaseError } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'

const STATUS_KEY = ['core', 'classifier-status']
const TRIES_AGAIN = 3

const VERIFY_REFUSALS = {
    // The shared text speaks of a change that may be saved, and a check changes nothing. But its request is paid
    unknown_outcome:
        'The server did not answer. The check may have run: a new check is one more paid request to the provider.',
}

/** A new try of a refusal gets the same answer. */
const shouldTryAgain = (failures: number, error: Error) =>
    failures < TRIES_AGAIN && !(error instanceof FerrobaseError && error.code === 'rejected')

// The app has one type of connection, which knows no function
const useCoreConnection = () => useFerrobase().connection as Connection<Rpc>

/**
 * The state of the classifier. It is no live value: a screen reads it when it opens, and `useVerifyClassifier` reads it
 * again. `state` and `hasKey` are only there for an owner or an admin. The server refuses a guest, so a guest does not ask.
 */
export function useClassifierStatus() {
    const connection = useCoreConnection()
    const { role } = useCurrentRole()
    return useQuery({
        queryKey: STATUS_KEY,
        queryFn: () => connection.call('core.classifierStatus', null),
        enabled: role !== null && role !== 'guest',
        retry: shouldTryAgain,
    })
}

/** Makes one request to the provider, which costs money. It can end a pause or start one. */
export function useVerifyClassifier() {
    const connection = useCoreConnection()
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: () => connection.call('core.classifierVerify', null),
        onError: showRefusal('classifier.verify', VERIFY_REFUSALS),
        // With the wait: the button and the state change together
        onSettled: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
    })
}
