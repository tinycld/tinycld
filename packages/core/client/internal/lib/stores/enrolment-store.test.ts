import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import {
    confirmEnrolment,
    endEnrolment,
    leaveEnrolment,
    newEnrolmentSecret,
    useEnrolmentStore,
} from '@tinycld/core/client/internal/lib/stores/enrolment-store'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, type Session } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { totpCode } from '../../../../../../tests/e2e/harness/totp'

const PASSWORD = 'TestUser1234!'
const START = {
    isEnrolling: false,
    recoveryCodes: [],
    mustSignInAgain: false,
    isAnswerLost: false,
}

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
    const admin = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await admin.signIn('admin@tinycld.org', 'AdminPass1234!')
    await admin.reauth({ password: 'AdminPass1234!' })
    await admin.admin.updateSettings({ requireMfa: true })
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

afterEach(() => {
    vi.restoreAllMocks()
})

/** Signs in with the password, up to the first code of a new authenticator app. */
async function startEnrolment(
    email: string,
    password = PASSWORD
): Promise<{ session: Session; code: string }> {
    const session = currentSession()
    if (session === null) throw new Error('no server is active')
    await session.signIn(email, password)
    expect(session.auth.pending?.purpose).toBe('mfa_enrol')
    const { secret } = await session.auth.startMfaEnrol()
    return { session, code: totpCode(secret) }
}

test('the user gets the recovery codes when the device cannot save the sign-in', async () => {
    const { session, code } = await startEnrolment('collaborator@tinycld.org')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const write = vi.spyOn(tokenStorage, 'set').mockRejectedValue(new Error('locked'))
    await confirmEnrolment(code)
    write.mockRestore()

    expect(session.auth.state).toBe('signedOut')
    const { recoveryCodes, ...rest } = useEnrolmentStore.getState()
    expect(rest).toEqual({ isEnrolling: false, mustSignInAgain: true, isAnswerLost: false })
    expect(recoveryCodes.length).toBeGreaterThan(1)

    // No log and no store of the device has a code
    expect(warned).toHaveBeenCalledWith('[core.auth.enrolment]', expect.any(String), {
        code: 'storage',
    })
    const kept = JSON.stringify([
        Object.entries(localStorage),
        warned.mock.calls,
        logged.mock.calls.map(String),
    ])
    expect(recoveryCodes.filter(text => kept.includes(text))).toEqual([])

    // The server took the first code, so the codes are good for the next sign-in
    await session.signIn('collaborator@tinycld.org', PASSWORD)
    expect(session.auth.pending?.purpose).toBe('mfa_verify')
    await session.runSignIn(auth => auth.verifyMfa({ recoveryCode: recoveryCodes[0] }))
    expect(session.auth.state).toBe('signedIn')
    await session.auth.signOut()
    expect(useEnrolmentStore.getState()).toEqual(START)
})

// Ferrobase sends both calls for the signed-in user when no sign-in waits, so the codes of that user would change
test('a late step of an ended sign-in sends nothing for the user who is signed in now', async () => {
    const { session, code } = await startEnrolment('admin@tinycld.org', 'AdminPass1234!')
    await session.runSignIn(auth => auth.confirmMfaEnrol(code))
    expect(session.auth.state).toBe('signedIn')
    const recoveryCodes = ['code of the signed-in user']
    useEnrolmentStore.setState({ isEnrolling: true, recoveryCodes })

    const sent = vi.spyOn(globalThis, 'fetch')
    await expect(newEnrolmentSecret()).rejects.toMatchObject({ code: 'other_user' })
    await expect(confirmEnrolment('123456')).rejects.toMatchObject({ code: 'other_user' })
    expect(sent).not.toHaveBeenCalled()
    expect(useEnrolmentStore.getState()).toMatchObject({ isEnrolling: true, recoveryCodes })
    await session.auth.signOut()
})

test('an answer with no codes ends the step, and the notice tells how to get them', async () => {
    const { session, code } = await startEnrolment('user@tinycld.org')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // The server does not get the request, so the user of the next test has no second factor yet
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}))
    await expect(confirmEnrolment(code)).rejects.toMatchObject({ code: 'invalid_message' })
    expect(session.auth.state).toBe('signedOut')
    expect(useSignInNoticeStore.getState().notice).toContain('New recovery codes')
    expect(useEnrolmentStore.getState()).toEqual(START)
    useSignInNoticeStore.getState().clear()
})

test('a new secret that does not come keeps the lost answer in mind', async () => {
    const { session } = await startEnrolment('user@tinycld.org')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useEnrolmentStore.setState({ isAnswerLost: true })
    const sending = vi.spyOn(globalThis, 'fetch')
    sending.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(newEnrolmentSecret()).rejects.toMatchObject({ code: 'offline' })
    expect(useEnrolmentStore.getState().isAnswerLost).toBe(true)

    // The server took the code of before, so the step is gone
    sending.mockResolvedValueOnce(
        Response.json(
            { error: { code: 'pending_expired', message: 'text of the server' } },
            { status: 401 }
        )
    )
    await expect(newEnrolmentSecret()).rejects.toMatchObject({ code: 'pending_expired' })
    expect(session.auth.state).toBe('signedOut')
    expect(useSignInNoticeStore.getState().notice).toContain('New recovery codes')
    expect(useEnrolmentStore.getState()).toEqual(START)
    useSignInNoticeStore.getState().clear()

    await session.signIn('user@tinycld.org', PASSWORD)
    useEnrolmentStore.setState({ isAnswerLost: true })
    await newEnrolmentSecret()
    expect(useEnrolmentStore.getState()).toEqual(START)
    await session.auth.signOut()
})

/** Leaves the step, as "Back to sign in" does, while the code is on its way. The answer then is `answer`. */
async function leaveWhileSending(
    session: Session,
    code: string,
    answer: () => Promise<Response>,
    beforeAnswer: () => Promise<unknown> = async () => {}
) {
    const { promise: sent, resolve: onSent } = Promise.withResolvers<void>()
    const { promise: released, resolve: release } = Promise.withResolvers<void>()
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith('/mfa/enrol/confirm')) return real(input, init)
        onSent()
        await released
        return answer()
    })
    const result = confirmEnrolment(code).catch((error: unknown) => error)
    await sent
    leaveEnrolment()
    void session.auth.signOut()
    expect(useSignInNoticeStore.getState().notice).toContain('may be on already')
    await beforeAnswer()
    release()
    await result
    vi.restoreAllMocks()
}

test('a user who leaves while the code is on its way gets the notice, and nothing stays for the next sign-in', async () => {
    const { session, code } = await startEnrolment('user@tinycld.org')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await leaveWhileSending(session, code, () => Promise.reject(new TypeError('Failed to fetch')))
    expect(useSignInNoticeStore.getState().notice).toContain('may be on already')
    expect(useEnrolmentStore.getState()).toEqual(START)
    useSignInNoticeStore.getState().clear()
})

test('a late failure during the sign-out keeps the notice, which is still true', async () => {
    const { session, code } = await startEnrolment('user@tinycld.org')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { promise: isHeld, resolve: endSignOut } = Promise.withResolvers<void>()
    const stopHolding = session.auth.onSignOut(() => isHeld)
    onTestFinished(async () => {
        endSignOut()
        stopHolding()
        await vi.waitFor(() => expect(session.auth.state).toBe('signedOut'))
        useSignInNoticeStore.getState().clear()
    })
    await leaveWhileSending(session, code, () => Promise.reject(new TypeError('Failed to fetch')))
    expect(session.auth.state).toBe('signingOut')
    expect(useSignInNoticeStore.getState().notice).toContain('may be on already')
})

// The next sign-out would show it
test('a late failure writes no notice while the next sign-in is at work', async () => {
    const { session, code } = await startEnrolment('user@tinycld.org')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const expired = { error: { code: 'pending_expired', message: 'text of the server' } }
    await leaveWhileSending(
        session,
        code,
        async () => Response.json(expired, { status: 401 }),
        async () => {
            await session.auth.signOut()
            await session.signIn('user@tinycld.org', PASSWORD)
        }
    )
    expect(session.auth.state).toBe('pending')
    expect(useSignInNoticeStore.getState().notice).toBeNull()
    await session.auth.signOut()
})

test('a refused code leaves nothing behind, and a sign-out during the request keeps the codes', async () => {
    const { session, code } = await startEnrolment('user@tinycld.org')
    const wrong = code === '000000' ? '000001' : '000000'
    await expect(confirmEnrolment(wrong)).rejects.toMatchObject({ code: 'invalid_code' })
    expect(session.auth.pending?.purpose).toBe('mfa_enrol')
    expect(useEnrolmentStore.getState()).toEqual(START)

    // No answer: nobody knows if the server took the code, until it refuses the next one
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const real = globalThis.fetch
    const sending = vi.spyOn(globalThis, 'fetch')
    sending.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(confirmEnrolment(wrong)).rejects.toMatchObject({ code: 'offline' })
    expect(useEnrolmentStore.getState()).toEqual({ ...START, isAnswerLost: true })
    await expect(confirmEnrolment(wrong)).rejects.toMatchObject({ code: 'invalid_code' })
    expect(useEnrolmentStore.getState()).toEqual(START)
    leaveEnrolment()
    expect(useSignInNoticeStore.getState().notice).toBeNull()

    // “Back to sign in” during the request. The notice of a lost answer goes away when the codes come after all
    sending.mockImplementation(async (input, init) => {
        const response = await real(input, init)
        if (String(input).endsWith('/mfa/enrol/confirm')) {
            leaveEnrolment()
            await session.auth.signOut()
        }
        return response
    })
    await confirmEnrolment(code)
    expect(useSignInNoticeStore.getState().notice).toBeNull()
    expect(session.auth.state).toBe('signedOut')
    const { recoveryCodes, mustSignInAgain } = useEnrolmentStore.getState()
    expect(recoveryCodes.length).toBeGreaterThan(1)
    expect(mustSignInAgain).toBe(true)
    endEnrolment()
    expect(useEnrolmentStore.getState()).toEqual(START)
})
