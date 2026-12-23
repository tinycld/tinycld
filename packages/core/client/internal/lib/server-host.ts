import { hostOf } from '@tinycld/core/client/internal/lib/server-origin'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'

/** The host name of the server this app talks to, with no port, or null before it is known. */
export function serverHostname(): string | null {
    const address = getResolvedAddress()
    return address === null ? null : hostOf(address).replace(/:\d+$/, '')
}
