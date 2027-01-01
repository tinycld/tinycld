// What the server says about the sign-in of the own account. None of it is a live row, so each change reads it again.
import { FerrobaseError } from '@ferrobase/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { readRequireMfa } from '@tinycld/core/client/internal/lib/operator/require-mfa'
import { useOperatorRead } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { isRecord, isSessionEnd } from '@tinycld/core/client/lib/errors'
import { refusalOf, type ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { useFocusEffect } from 'one'
import { useCallback } from 'react'

const SECURITY_KEY = 'settings.security'

/** One more try: then the page says that the value is absent, and the user has a button for the next one. */
const retry = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

/** Reads the second factor, the sessions and the setting again. */
export function useRefreshSecurity() {
    const queryClient = useQueryClient()
    return useCallback(
        () => queryClient.invalidateQueries({ queryKey: [SECURITY_KEY] }),
        [queryClient]
    )
}

/** On native the screen stays below the next one, and another device can change each value meanwhile. */
export function useRefreshSecurityOnFocus() {
    const refresh = useRefreshSecurity()
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
}

export interface SecondFactorState {
    isEnrolled: boolean
    /** The organization requires it, so the server refuses to turn it off. */
    isRequired: boolean
    /** How many recovery codes the user did not use. */
    codesLeft: number
}

function secondFactorOf(answer: unknown): SecondFactorState {
    const mfa = isRecord(answer) ? answer.mfa : undefined
    if (!isRecord(mfa) || typeof mfa.enrolled !== 'boolean') {
        throw new FerrobaseError('invalid_message', 'the answer has no state of the second factor')
    }
    const { enrolled, required, recoveryCodesLeft } = mfa
    return {
        isEnrolled: enrolled,
        isRequired: required === true,
        codesLeft: typeof recoveryCodesLeft === 'number' ? recoveryCodesLeft : 0,
    }
}

const SECOND_FACTOR_KEY = [SECURITY_KEY, 'second-factor']

async function readSecondFactor(serverFetch: ServerFetch, signal?: AbortSignal) {
    const response = await serverFetch('/api/auth/me', { signal })
    if (!response.ok) throw await refusalOf(response, 'the account did not load')
    return secondFactorOf(await response.json())
}

export function useSecondFactor() {
    const serverFetch = useServerFetch()
    return useQuery({
        queryKey: SECOND_FACTOR_KEY,
        queryFn: ({ signal }) => readSecondFactor(serverFetch, signal),
        retry,
    })
}

/**
 * Asks the server now, one time, and shows the answer. Null when no answer comes. Not `refetch`: it waits for the network
 * with no end while the browser is offline.
 */
export function useReadSecondFactor() {
    const serverFetch = useServerFetch()
    const queryClient = useQueryClient()
    return async (): Promise<SecondFactorState | null> => {
        // An older read must not write over this one
        await queryClient.cancelQueries({ queryKey: SECOND_FACTOR_KEY })
        try {
            const state = await readSecondFactor(serverFetch)
            queryClient.setQueryData(SECOND_FACTOR_KEY, state)
            return state
        } catch {
            // The caller has the error of the step itself, and the page has its own read
            return null
        }
    }
}

export function useSessions() {
    const accountStep = useAccountStep()
    return useQuery({
        queryKey: [SECURITY_KEY, 'sessions'],
        queryFn: async () => {
            const rows = await accountStep(auth => auth.listSessions())
            // The network address of a device stays out of the state of the app: the page does not show it
            const devices = rows.map(({ id, current, kind, lastUsedAt, userAgent }) => ({
                id,
                isCurrent: current,
                isImpersonation: kind === 'impersonation',
                lastUsedAt,
                userAgent,
            }))
            // The own device, then the one of the last use
            return devices.sort(
                (a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.lastUsedAt - a.lastUsedAt
            )
        },
        retry,
    })
}

export type SignedInDevice = NonNullable<ReturnType<typeof useSessions>['data']>[number]

/** Only for the operator group `mfa`. The server refuses each other person. */
export const useRequireMfa = () => useOperatorRead('mfa', readRequireMfa)
