import { packages, slot } from 'ferrobase:packages'
import { useQuery } from '@tanstack/react-query'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { coreFormHosts, formHostsOf } from '@tinycld/core/client/internal/lib/forms/package-hosts'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'

export type { FormHost }

// Fixed in the build
const entries = slot('core.formHosts')

const labelOf = (name: string) => packages.find(found => found.name === name)?.nav?.label ?? name

const QUERY = {
    queryKey: ['core.formHosts'],
    queryFn: () => formHostsOf(entries, labelOf),
    // With no entry there is nothing to wait for
    enabled: entries.length > 0,
    // Files of the build, which do not change
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: 'always' as const,
    refetchOnReconnect: true,
}

/**
 * The form hosts of the app. Those of core are there at once. Those of the packages come with `isReady`, after their
 * entries loaded. When a file of a package does not come, `isReady` is true and the list lacks it.
 */
export function useFormHosts(): { hosts: readonly FormHost[]; isReady: boolean } {
    // The hosts are the same for each user, and a page above the sign-in asks for them too
    const { data, isPending } = useQuery(QUERY, publicQueryClient)
    return { hosts: data ?? coreFormHosts, isReady: entries.length === 0 || !isPending }
}

/** The host with this key. A host of a package is `undefined` until the hosts loaded: see `useFormHosts`. */
export function useFormHost(key: string | undefined): FormHost | undefined {
    return useFormHosts().hosts.find(host => host.key === key)
}
