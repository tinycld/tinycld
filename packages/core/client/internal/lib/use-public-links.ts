import { skipToken, useQuery } from '@tanstack/react-query'
import { readPublicConfig } from '@tinycld/core/client/internal/lib/public-config'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'

const PRIVACY_URL = 'https://tinycld.org/privacy'
const SOURCE_URL = 'https://github.com/tinycld/tinycld'

/** The links about this server: those of the operator, or those of TinyCld until the server answers and with no value. */
export function usePublicLinks() {
    const address = useServerAddress()
    const { data } = useQuery({
        queryKey: ['core.public-links', address],
        queryFn: address === null ? skipToken : () => readPublicConfig(address),
    })
    return {
        privacyUrl: data?.privacyUrl ?? PRIVACY_URL,
        sourceUrl: data?.sourceUrl ?? SOURCE_URL,
    }
}
