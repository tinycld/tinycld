// @vitest-environment happy-dom
import { ClientResponseError } from 'pocketbase'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const update = vi.fn()
const authWithPassword = vi.fn()
const requestPasswordReset = vi.fn()
const confirmPasswordReset = vi.fn()
const captureException = vi.fn()

const authStore = {
    record: { id: 'user_1', username: 'ada' } as { id: string; username: string } | null,
    clear: vi.fn(),
}

vi.mock('@tinycld/core/lib/pocketbase', () => ({
    pb: {
        authStore,
        collection: () => ({
            update,
            authWithPassword,
            requestPasswordReset,
            confirmPasswordReset,
        }),
    },
}))

vi.mock('@tinycld/core/lib/errors', () => ({
    captureException: (...args: unknown[]) => captureException(...args),
}))

async function importChangePassword() {
    return (await import('@tinycld/core/lib/account-password')).changeMyPassword
}

const args = {
    oldPassword: 'old-secret',
    newPassword: 'new-secret-1',
    passwordConfirm: 'new-secret-1',
}

describe('changeMyPassword', () => {
    afterEach(() => {
        update.mockReset()
        authWithPassword.mockReset()
        captureException.mockReset()
        authStore.record = { id: 'user_1', username: 'ada' }
    })

    it('updates the auth record then re-authenticates with the new password', async () => {
        const changeMyPassword = await importChangePassword()
        await changeMyPassword(args)

        expect(update).toHaveBeenCalledWith('user_1', {
            oldPassword: 'old-secret',
            password: 'new-secret-1',
            passwordConfirm: 'new-secret-1',
        })
        // The username: the account email is not a sign-in name.
        expect(authWithPassword).toHaveBeenCalledWith('ada', 'new-secret-1')
    })

    it('throws when there is no authenticated user', async () => {
        authStore.record = null
        const changeMyPassword = await importChangePassword()

        await expect(changeMyPassword(args)).rejects.toThrow('Not authenticated')
        expect(update).not.toHaveBeenCalled()
    })

    it('does not catch update failures (surfaced inline to the form)', async () => {
        const updateError = new Error('old password is invalid')
        update.mockRejectedValueOnce(updateError)
        const changeMyPassword = await importChangePassword()

        await expect(changeMyPassword(args)).rejects.toThrow('old password is invalid')
        expect(authWithPassword).not.toHaveBeenCalled()
        expect(captureException).not.toHaveBeenCalled()
    })

    // With MFA on, the re-auth answers with a second step, not a session. The
    // old session is dead, so it is dropped and the step is handed to the
    // login overlay; the change itself succeeded and must not throw.
    it('hands the second step to the login overlay when MFA is on', async () => {
        authWithPassword.mockRejectedValueOnce(
            new ClientResponseError({
                status: 401,
                response: { mfaToken: 'tok', methods: ['totp'] },
            })
        )
        const changeMyPassword = await importChangePassword()
        await expect(changeMyPassword(args)).resolves.toBeUndefined()

        const { useSignInStepStore } = await import('@tinycld/core/lib/stores/sign-in-step-store')
        expect(useSignInStepStore.getState().step).toEqual({
            kind: 'mfa',
            token: 'tok',
            methods: ['totp'],
        })
        expect(authStore.clear).toHaveBeenCalled()
        expect(captureException).not.toHaveBeenCalled()
    })

    it('captures and rethrows when re-authentication fails', async () => {
        const reauthError = new Error('reauth failed')
        authWithPassword.mockRejectedValueOnce(reauthError)
        const changeMyPassword = await importChangePassword()

        await expect(changeMyPassword(args)).rejects.toThrow('reauth failed')
        expect(captureException).toHaveBeenCalledWith('account.changePassword.reauth', reauthError)
    })
})

describe('requestPasswordReset', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        authStore.record = { id: 'user_1', username: 'ada' }
    })

    it('calls PocketBase requestPasswordReset with the email', async () => {
        const { requestPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        requestPasswordReset.mockResolvedValueOnce(true)
        await fn('alice@example.com')
        expect(requestPasswordReset).toHaveBeenCalledWith('alice@example.com')
    })

    it('never throws and reports unexpected failures (no account enumeration)', async () => {
        const { requestPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        requestPasswordReset.mockRejectedValueOnce(new Error('boom'))
        await expect(fn('nobody@example.com')).resolves.toBeUndefined()
        expect(captureException).toHaveBeenCalledWith(
            'account.requestPasswordReset',
            expect.any(Error)
        )
    })
})

describe('confirmPasswordReset', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        authStore.record = { id: 'user_1', username: 'ada' }
    })

    it('forwards token and both passwords to PocketBase', async () => {
        const { confirmPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        confirmPasswordReset.mockResolvedValueOnce(true)
        await fn('tok-1', 'newpassword', 'newpassword')
        expect(confirmPasswordReset).toHaveBeenCalledWith('tok-1', 'newpassword', 'newpassword')
    })

    it('propagates errors so the confirm screen can surface them', async () => {
        const { confirmPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        confirmPasswordReset.mockRejectedValueOnce(new Error('invalid token'))
        await expect(fn('bad', 'pw12345678', 'pw12345678')).rejects.toThrow('invalid token')
    })

    // An expired or used link is the user's case, which the screen explains;
    // only an unexpected failure is an error report (TINYCLD-4S).
    it('does not report a refused token or password', async () => {
        const { confirmPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        confirmPasswordReset.mockRejectedValueOnce(
            new ClientResponseError({
                status: 400,
                response: { message: 'An error occurred while validating the submitted data.' },
            })
        )
        await expect(fn('expired', 'pw12345678', 'pw12345678')).rejects.toBeInstanceOf(
            ClientResponseError
        )
        expect(captureException).not.toHaveBeenCalled()
    })

    it('reports an unexpected failure', async () => {
        const { confirmPasswordReset: fn } = await import('@tinycld/core/lib/account-password')
        const failure = new ClientResponseError({ status: 500, response: {} })
        confirmPasswordReset.mockRejectedValueOnce(failure)
        await expect(fn('tok-1', 'pw12345678', 'pw12345678')).rejects.toBe(failure)
        expect(captureException).toHaveBeenCalledWith('account.confirmPasswordReset', failure)
    })
})
