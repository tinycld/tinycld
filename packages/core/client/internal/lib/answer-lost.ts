import { SignInError } from '@tinycld/core/client/lib/auth'

const LOST_CODES = new Set(['offline', 'invalid_message'])

/** No answer of the server came, or one that nobody can read. Nobody knows then if the server did the work. */
export const isAnswerLost = (error: unknown): boolean =>
    error instanceof SignInError && LOST_CODES.has(error.code)
