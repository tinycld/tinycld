import { packages, slot } from 'ferrobase:packages'
import { useQuery } from '@tanstack/react-query'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { coreFormHosts, formHostsOf } from '@tinycld/core/client/internal/lib/forms/package-hosts'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'

export type { FormHost }

// Fixed in the build
const entries = slot('core.formHosts')

const labelOf = (name: string) => packages.find(found => found.name === name)?.nav?.label ?? name

const queryFn = () => formHostsOf(entries, labelOf)

/**
 * The form hosts of the app. Those of core are there at once. Those of the packages come with `isReady`, after their
 * entries loaded. `isFailed` is true when a file of a package did not come: the list then lacks the hosts of that
 * package and has all others. `retry` loads again, as do the next screen with this hook and a network that comes back.
 */
export function useFormHosts(): {
    hosts: readonly FormHost[]
    isReady: boolean
    isFailed: boolean
    retry: () => void
} {
    // The hosts are the same for each user, and a page above the sign-in asks for them too
    const { data, isPending, refetch } = useQuery(
        {
            queryKey: ['core.formHosts'],
            queryFn,
            // With no entry there is nothing to wait for
            enabled: entries.length > 0,
            // Files of the build do not change. A list that lacks a package is stale at once, so it loads again
            staleTime: query => (query.state.data?.isFailed ? 0 : Number.POSITIVE_INFINITY),
            gcTime: Number.POSITIVE_INFINITY,
            networkMode: 'always',
        },
        publicQueryClient
    )
    return {
        hosts: data?.hosts ?? coreFormHosts,
        isReady: entries.length === 0 || !isPending,
        isFailed: data?.isFailed ?? false,
        retry: () => void refetch(),
    }
}

/** The host with this key. A host of a package is `undefined` until the hosts loaded: see `useFormHosts`. */
export function useFormHost(key: string | undefined): FormHost | undefined {
    return useFormHosts().hosts.find(host => host.key === key)
}
