// @vitest-environment happy-dom
import { acceptLinkToken } from '@tinycld/core/client/internal/lib/accept-link-token'
import { forgetLinkToken, keptLink } from '@tinycld/core/client/internal/lib/link-token'
import { afterEach, expect, test } from 'vitest'

const TOKEN = 'the-token-of-the-link'

function open(path: string) {
    history.replaceState(null, '', path)
    acceptLinkToken()
}

afterEach(() => forgetLinkToken())

test('the token leaves the address and stays for its own page only', () => {
    open(`/a/accept-invite?lang=en#token=${TOKEN}`)
    expect(location.hash).toBe('')
    expect(location.pathname + location.search).toBe('/a/accept-invite?lang=en')
    expect(keptLink('/a/accept-invite')).toMatchObject({ token: TOKEN, server: null })
    expect(keptLink('/a/setup')).toBeNull()
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(TOKEN)

    forgetLinkToken()
    expect(keptLink('/a/accept-invite')).toBeNull()
})

test('a hash of another page stays in the address, and no token comes from it', () => {
    open(`/a/settings#token=${TOKEN}`)
    expect(location.hash).toBe(`#token=${TOKEN}`)
    expect(keptLink('/a/accept-invite')).toBeNull()

    open('/a/reset-password#section')
    expect(location.hash).toBe('#section')
    expect(keptLink('/a/reset-password')).toBeNull()
})
