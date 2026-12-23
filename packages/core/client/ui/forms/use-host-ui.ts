import { useQuery } from '@tanstack/react-query'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import type { FormHostUi } from '@tinycld/core/client/lib/forms/host-ui'

/** The host's lazy UI module. React Query caches the promise, so every field shares one load. */
export function useHostUi(host: FormHost | undefined): FormHostUi | null {
    const { data } = useQuery({
        queryKey: ['forms', 'host-ui', host?.key],
        queryFn: () => (host ? host.ui() : Promise.resolve(null)),
        enabled: Boolean(host),
        staleTime: Number.POSITIVE_INFINITY,
    })
    return data ?? null
}
