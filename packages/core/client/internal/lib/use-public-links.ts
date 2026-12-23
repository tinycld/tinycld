import { usePublicConfig } from '@tinycld/core/client/internal/lib/use-public-config'

const PRIVACY_URL = 'https://tinycld.org/privacy'
const SOURCE_URL = 'https://github.com/tinycld/tinycld'

/** The links about this server: those of the operator, or those of TinyCld until the server answers and with no value. */
export function usePublicLinks() {
    const { config } = usePublicConfig()
    return {
        privacyUrl: config?.privacyUrl ?? PRIVACY_URL,
        sourceUrl: config?.sourceUrl ?? SOURCE_URL,
    }
}
