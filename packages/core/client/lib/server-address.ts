import { pageOrigin } from '@tinycld/core/client/internal/lib/page-origin'
import { normalizeAddress, requireAddress } from '@tinycld/core/client/internal/lib/server-origin'
import { useServersStore } from '@tinycld/core/client/lib/servers'
import { UserError } from '@tinycld/core/client/lib/user-error'

/**
 * The origin of the server that this app talks to: the origin of the page on web, the active saved server on native.
 * Null on native before the user chose one.
 */
export const getResolvedAddress = (): string | null =>
    pageOrigin() ?? useServersStore.getState().active

export const subscribeResolvedAddress = (listener: () => void): (() => void) =>
    useServersStore.subscribe((state, previous) => {
        if (state.active !== previous.active) listener()
    })

const notTinyCld = () => new UserError('That address did not answer like a TinyCld server.')

function productOf(body: string): unknown {
    try {
        return (JSON.parse(body) as { product?: unknown } | null)?.product
    } catch {
        return undefined
    }
}

async function ask(url: string, timeoutMs: number) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
        // Not the `fetch` of the `Db`, which sends the token of the current session to the current server
        const response = await fetch(url, { credentials: 'omit', signal: controller.signal })
        return { response, body: await response.text() }
    } catch {
        throw new UserError(
            controller.signal.aborted
                ? 'The server did not answer in time.'
                : 'No server answered at that address. Check the address and your connection.'
        )
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Resolves when a TinyCld server answers at `address`, and rejects with a text for the user when not. A host that
 * answers each path with a page is alive but is no server, so the answer itself must name the product.
 *
 * A web page can ask only its own server: its policy refuses each request to another one.
 */
export async function probeServer(address: string, timeoutMs = 5000): Promise<void> {
    const origin = requireAddress(address)
    const { response, body } = await ask(`${origin}/api/core/public-config`, timeoutMs)
    if (response.status >= 500) throw new UserError(`Server returned HTTP ${response.status}`)
    if (!response.ok || productOf(body) !== 'tinycld') throw notTinyCld()
    // A sign-in does not survive a redirect, and its password would go to the first address
    const answered = normalizeAddress(response.url)
    if (answered !== null && answered !== origin) {
        throw new UserError(`That address leads to ${answered}. Enter that address.`)
    }
}
