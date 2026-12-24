// The form of a new password and the server have the same rules for its length. A password that only the server refuses
// shows its reason late, and one that only the form refuses is lost for the user.
import { newPasswordSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startCoreServer, type TestServer } from './internal/test-server'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

const JSON_TYPE = { 'content-type': 'application/json' }

test.each([
    ['12 characters', 'harbor lamp1', true],
    ['11 characters', 'harbor lamp', false],
    ['12 emoji', '😀'.repeat(12), true],
    ['11 emoji', '😀'.repeat(11), false],
    // The server counts the NFKC form: this ligature is two letters there
    ['6 ligatures', '\ufb01'.repeat(6), true],
    ['5 ligatures', '\ufb01'.repeat(5), false],
    // A letter and its accent are one there
    ['6 letters with an accent of their own', 'e\u0301'.repeat(6), false],
    ['12 letters with an accent of their own', 'e\u0301'.repeat(12), true],
    ['256 bytes', 'xy'.repeat(128), true],
    ['257 bytes', `${'xy'.repeat(128)}z`, false],
    // Of the typed text, and not of the NFKC form
    ['300 bytes, and 200 in the NFKC form', 'e\u0301'.repeat(100), false],
])('the form and the server agree on a password of %s', async (_, password, isPermitted) => {
    const user = await server.signIn({ role: 'member' })
    const answer = await user.fetch('/api/auth/password/change', {
        method: 'POST',
        headers: JSON_TYPE,
        body: JSON.stringify({ password }),
    })
    const code = answer.ok ? null : (await answer.json()).error.code
    // 'weak_password' is for too few characters, and 'invalid_request' for too many bytes
    if (isPermitted) expect(code).toBeNull()
    else expect(['weak_password', 'invalid_request']).toContain(code)
    const { error } = newPasswordSchema.safeParse({ password, confirmPassword: password })
    expect(error?.issues.map(({ path }) => path.join('.')) ?? []).toEqual(
        isPermitted ? [] : ['password']
    )
})
