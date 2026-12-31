// The texts for the codes of `core.classifierStatus` and `core.classifierVerify`.
import type { Rpc } from '@tinycld/core/ferrobase-rpc'

type Status = Rpc['core.classifierStatus']['result']
type VerifyAnswer = Rpc['core.classifierVerify']['result']

type Tone = 'good' | 'neutral' | 'problem'

interface StatusText {
    tone: Tone
    title: string
    detail: string
}

const PAUSES: Partial<Record<string, StatusText>> = {
    auth_failed: {
        tone: 'problem',
        title: 'Classification is paused',
        detail: 'The provider refused the key. Set a correct key on the server, then verify the connection.',
    },
    no_credits: {
        tone: 'problem',
        title: 'Classification is paused',
        detail: 'The account at the provider has no credits. Add credits there, then verify the connection.',
    },
    access_denied: {
        tone: 'problem',
        title: 'Classification is paused',
        detail: 'The key may not use the model. Give it access at the provider, then verify the connection.',
    },
}

const UNKNOWN_PAUSE: StatusText = {
    tone: 'problem',
    title: 'Classification is paused',
    detail: 'The provider refused a request. Verify the connection to see the reason.',
}

/** Who can give the server a key, as `useClassifierKey` says it. */
type KeyWay = 'form' | 'fixed' | 'command' | undefined

const NO_KEY = {
    command: ' The person who runs the server sets a key of OpenRouter with this command:',
    form: ' Set a key of OpenRouter below.',
    fixed: '',
}

const WITH_KEY = {
    command: ' For another key, the person who runs the server uses this command:',
    form: '',
    fixed: '',
}

export function statusText({ available, state, hasKey }: Status, way: KeyWay): StatusText {
    if (!hasKey) {
        return {
            tone: 'neutral',
            title: 'No key is set',
            detail: `Classification is off.${way ? NO_KEY[way] : ''}`,
        }
    }
    if (state === 'auth_failed' && way === 'form') {
        return {
            tone: 'problem',
            title: 'Classification is paused',
            detail: 'The provider refused the key. Set a correct key below, then verify the connection.',
        }
    }
    if (state !== undefined && state !== 'ok') return PAUSES[state] ?? UNKNOWN_PAUSE
    if (available) {
        return {
            tone: 'good',
            title: 'Classification is on',
            detail: `A key is set.${way ? WITH_KEY[way] : ''}`,
        }
    }
    return {
        tone: 'problem',
        title: 'Classification is off',
        detail: 'The address of the provider is wrong. The person who runs the server must correct the setting classifierEndpoint.',
    }
}

const WRONG_ANSWER = 'The provider gave an answer that the server cannot use. Try again later.'
const NO_ANSWER = 'The provider gave no answer. Try again later.'

const VERIFY_ERRORS: Partial<Record<string, string>> = {
    missing_key: 'No key is set.',
    invalid_endpoint: 'The address of the provider is wrong.',
    too_many_requests: 'You can verify the connection 10 times in an hour. Try again later.',
    authentication_failed: 'The provider refused the key.',
    insufficient_credits: 'The account at the provider has no credits.',
    access_denied: 'The key may not use the model.',
    provider_unavailable: NO_ANSWER,
    transport_error: NO_ANSWER,
    request_rejected: 'The provider refused the request.',
    unavailable: 'The server may not connect to the provider.',
    invalid_json: WRONG_ANSWER,
    missing_answer: WRONG_ANSWER,
    invalid_choice: WRONG_ANSWER,
    invalid_confidence: WRONG_ANSWER,
    invalid_probabilities: WRONG_ANSWER,
}

export const verifyText = ({ ok, error }: VerifyAnswer): string =>
    ok
        ? 'The connection works.'
        : (VERIFY_ERRORS[error] ?? 'The check did not work. Try again later.')
