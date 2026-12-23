import { FerrobaseError } from '@ferrobase/client'
import { useQuery } from '@tanstack/react-query'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { proofSchemas } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useRef, useState } from 'react'
import type { TextInputInstance } from 'react-native'

/** What goes with the password: nothing, a code of the authenticator app, or a recovery code. */
export type SecondFactor = keyof typeof proofSchemas

interface ProofNeeds {
    hasPassword: boolean
    hasSecondFactor: boolean
}

/** What the server wants as a proof from this user. Undefined until it answers, and after a failure. */
function useProofNeeds(): ProofNeeds | undefined {
    const serverFetch = useServerFetch()
    const { data } = useQuery({
        queryKey: ['auth.proof-needs'],
        queryFn: async ({ signal }) => {
            const response = await serverFetch('/api/auth/me', { signal })
            if (!response.ok) {
                throw new FerrobaseError('no_proof_needs', `status ${response.status}`)
            }
            const body: unknown = await response.json()
            const { hasPassword, mfa } = isRecord(body) ? body : {}
            return {
                hasPassword: hasPassword !== false,
                hasSecondFactor: isRecord(mfa) && mfa.enrolled === true,
            }
        },
        // The dialog also works without the answer: the server then says that it wants a code
        retry: false,
        // Another page can turn the second factor on or off
        gcTime: 0,
    })
    return data
}

const WRONG_PASSWORD = { text: 'That password is not correct.', field: 'password' }
const CODE_IS_NEEDED = { text: 'Enter the code from your authenticator app too.', field: 'code' }

/** The same refusal, at the field that the user must correct. */
function refusalOf({ code, message }: SignInError, factor: SecondFactor): SignInError {
    if (code === 'invalid_credentials') return new SignInError(code, WRONG_PASSWORD)
    if (code !== 'invalid_code') return new SignInError(code, { text: message })
    if (factor === 'none') return new SignInError(code, CODE_IS_NEEDED)
    const field = factor === 'totp' ? 'code' : 'recoveryCode'
    return new SignInError(code, { text: 'That code is not correct. Try the next one.', field })
}

/** The form of `ReauthDialog`. */
export function useProofForm({ onProved }: { onProved: () => void }) {
    const needs = useProofNeeds()
    const accountStep = useAccountStep()
    const [isCodeAsked, setIsCodeAsked] = useState(false)
    const [isRecovery, setIsRecovery] = useState(false)
    const [isFactorFocused, setIsFactorFocused] = useState(false)
    const passwordRef = useRef<TextInputInstance>(null)
    const codeRef = useRef<TextInputInstance>(null)

    const hasSecondFactor = isCodeAsked || needs?.hasSecondFactor === true
    const givenFactor = isRecovery ? 'recovery' : 'totp'
    const factor: SecondFactor = hasSecondFactor ? givenFactor : 'none'

    // A browser takes the focus from the button that the user pressed, because it becomes disabled
    const focusField = (code: string) => {
        if (isGone()) return
        if (code !== 'invalid_code') passwordRef.current?.focus()
        else if (factor === 'none') {
            setIsFactorFocused(true)
            setIsCodeAsked(true)
        } else codeRef.current?.focus()
    }

    const { reset, isGone, ...form } = useAuthForm({
        schema: proofSchemas[factor],
        defaultValues: { password: '', code: '', recoveryCode: '' },
        operation: 'confirm the user',
        isReusable: true,
        save: async ({ password, code, recoveryCode }) => {
            const second = { none: {}, totp: { totp: code }, recovery: { recoveryCode } }[factor]
            try {
                await accountStep(auth => auth.reauth({ password, ...second }))
            } catch (error) {
                if (!(error instanceof SignInError)) throw error
                focusField(error.code)
                throw refusalOf(error, factor)
            }
        },
        onSaved: () => {
            reset()
            onProved()
        },
    })
    return {
        ...form,
        reset,
        hasPassword: needs?.hasPassword !== false,
        factor,
        isFactorFocused,
        switchFactor: () => {
            setIsRecovery(!isRecovery)
            setIsFactorFocused(true)
        },
        passwordRef,
        codeRef,
    }
}
