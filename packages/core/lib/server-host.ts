import { getResolvedAddress } from '@tinycld/core/lib/server-address'
import { hostOf } from '@tinycld/core/lib/server-origin'

/** The host name of the server this app talks to, with no port, or null before it is known. */
export function serverHostname(): string | null {
    const address = getResolvedAddress()
    return address === null ? null : hostOf(address).replace(/:\d+$/, '')
}
