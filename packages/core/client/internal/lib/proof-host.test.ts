import { FerrobaseError } from '@ferrobase/client'
import { createProofHost } from '@tinycld/core/client/internal/lib/proof-host'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { expect, test, vi } from 'vitest'

const refusal = () => new FerrobaseError('reauth_required', 'A new proof is needed')
const CANCELLED = { code: 'reauth_cancelled' }

/** A request that the server refuses `refusals` times. */
const request = <T>(refusals: number, result: T) => {
    let left = refusals
    return vi.fn(async () => {
        if (left === 0) return result
        left -= 1
        throw refusal()
    })
}

/** `user.isClosed` tells that another user took the place of the one of the screen. */
function mountedHost() {
    const user = { isClosed: false }
    const host = createProofHost(user)
    const unmount = host.mount()
    return { host, unmount, user }
}

const OTHER_USER = { code: 'other_user' }

const refusalOfRoute = (code = 'reauth_required') =>
    Response.json({ error: { code, message: 'text of the server' } }, { status: 403 })

const opened = (host: ReturnType<typeof createProofHost>) =>
    vi.waitFor(() => expect(host.read().isOpen).toBe(true))

test('a request that needs no proof opens nothing, and its own error comes through', async () => {
    const { host } = mountedHost()
    await expect(host.withProof(async () => 'done')).resolves.toBe('done')
    const own = new Error('its own')
    await expect(host.withProof(() => Promise.reject(own))).rejects.toBe(own)
    expect(host.read()).toEqual({ id: 0, isOpen: false })
})

test('after the proof the request goes one time more', async () => {
    const { host } = mountedHost()
    const run = request(1, 'done')
    const result = host.withProof(run)
    await opened(host)
    host.confirm()
    await expect(result).resolves.toBe('done')
    expect(run).toHaveBeenCalledTimes(2)
    expect(host.read().isOpen).toBe(false)
})

test('a second refusal is an error of the caller, and no second dialog', async () => {
    const { host } = mountedHost()
    const run = request(5, 'done')
    const result = host.withProof(run)
    await opened(host)
    host.confirm()
    await expect(result).rejects.toMatchObject({ code: 'reauth_required' })
    expect(run).toHaveBeenCalledTimes(2)
    expect(host.read()).toEqual({ id: 1, isOpen: false })
})

test('the refusal of a step of the sign-in counts too', async () => {
    const { host } = mountedHost()
    let isFirst = true
    const result = host.withProof(async () => {
        if (!isFirst) return 'done'
        isFirst = false
        throw new SignInError('reauth_required', { text: 'Sign in again' })
    })
    await opened(host)
    host.confirm()
    await expect(result).resolves.toBe('done')
})

test('two requests share one dialog, and both go on', async () => {
    const { host } = mountedHost()
    const results = [host.withProof(request(1, 'a')), host.withProof(request(1, 'b'))]
    await opened(host)
    host.confirm()
    await expect(Promise.all(results)).resolves.toEqual(['a', 'b'])
    expect(host.read()).toEqual({ id: 1, isOpen: false })
})

test('a refusal that comes after the proof of another request opens no dialog', async () => {
    const { host } = mountedHost()
    let refuse = (_error: unknown) => {}
    const late = vi
        .fn<() => Promise<string>>()
        .mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
        .mockResolvedValue('late')
    const lateResult = host.withProof(late)
    const first = host.withProof(request(1, 'first'))
    await opened(host)
    host.confirm()
    await first
    refuse(refusal())
    await expect(lateResult).resolves.toBe('late')
    expect(host.read()).toEqual({ id: 1, isOpen: false })
})

test('a cancel ends each request that waits, and the next one asks again', async () => {
    const { host } = mountedHost()
    const run = request(1, 'a')
    const results = Promise.allSettled([host.withProof(run), host.withProof(request(1, 'b'))])
    await opened(host)
    host.cancel()
    for (const result of await results) {
        expect(result).toMatchObject({ status: 'rejected', reason: CANCELLED })
    }
    expect(run).toHaveBeenCalledTimes(1)

    const again = host.withProof(request(1, 'again'))
    await vi.waitFor(() => expect(host.read()).toEqual({ id: 2, isOpen: true }))
    host.confirm()
    await expect(again).resolves.toBe('again')
})

test('the end of the screen is a cancel, also for a refusal that comes after it', async () => {
    const { host, unmount } = mountedHost()
    const waiting = host.withProof(request(1, 'a'))
    await opened(host)
    unmount()
    await expect(waiting).rejects.toMatchObject(CANCELLED)
    await expect(host.withProof(request(1, 'b'))).rejects.toMatchObject(CANCELLED)
    expect(host.read().isOpen).toBe(false)

    // StrictMode ends each screen one time and starts it again
    host.mount()
    const again = host.withProof(request(1, 'c'))
    await opened(host)
    host.confirm()
    await expect(again).resolves.toBe('c')
})

test('after a change of the user, no request goes out', async () => {
    const { host, user } = mountedHost()
    user.isClosed = true
    const run = request(0, 'done')
    await expect(host.withProof(run)).rejects.toMatchObject(OTHER_USER)
    expect(run).not.toHaveBeenCalled()
})

test('a refusal that comes after a change of the user asks nobody', async () => {
    const { host, user } = mountedHost()
    const run = vi.fn(async () => {
        user.isClosed = true
        throw refusal()
    })
    await expect(host.withProof(run)).rejects.toMatchObject(OTHER_USER)
    expect(host.read().isOpen).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
})

test.each([
    ['the proof', (host: ReturnType<typeof createProofHost>) => host.confirm()],
    ['the end of the screen', (host: ReturnType<typeof createProofHost>) => host.cancel()],
])('a change of the user before %s stops the second request', async (_, end) => {
    const { host, user } = mountedHost()
    const run = request(1, 'done')
    const result = host.withProof(run)
    await opened(host)
    user.isClosed = true
    end(host)
    await expect(result).rejects.toMatchObject(OTHER_USER)
    expect(run).toHaveBeenCalledTimes(1)
})

test('a refusal in the answer of a route asks for the proof too', async () => {
    const { host } = mountedHost()
    const run = vi
        .fn<() => Promise<Response>>()
        .mockResolvedValueOnce(refusalOfRoute())
        .mockResolvedValue(Response.json({ id: 'made' }))
    const result = host.withProof(run)
    await opened(host)
    host.confirm()
    expect(await (await result).json()).toEqual({ id: 'made' })
    expect(run).toHaveBeenCalledTimes(2)
})

test('each other answer of a route goes to the caller, who can read its body', async () => {
    const { host } = mountedHost()
    const denied = await host.withProof(async () => refusalOfRoute('rule_denied'))
    expect(await denied.json()).toMatchObject({ error: { code: 'rule_denied' } })
    const page = await host.withProof(async () => new Response('<html>', { status: 403 }))
    expect(await page.text()).toBe('<html>')
    expect(host.read()).toEqual({ id: 0, isOpen: false })

    // A second refusal is an answer as well, and no loop
    const result = host.withProof(async () => refusalOfRoute())
    await opened(host)
    host.confirm()
    expect(await (await result).json()).toMatchObject({ error: { code: 'reauth_required' } })
})

test('the dialog hears of each change', async () => {
    const { host } = mountedHost()
    const listener = vi.fn()
    const stop = host.subscribe(listener)
    const result = host.withProof(request(1, 'done'))
    await opened(host)
    host.confirm()
    await result
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    void host.withProof(request(1, 'done')).catch(() => {})
    await opened(host)
    expect(listener).toHaveBeenCalledTimes(2)
    host.cancel()
})
