import type { Auth } from '@ferrobase/client/auth'
import { tellAtSignIn } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
import { signOutOf } from '@tinycld/core/client/lib/session'

const ENDED = 'You are signed out on each device.'
const NOT_ENDED =
    'This device is signed out. The other devices can still be signed in, because the server did not answer. Sign in and try again.'

/** This device is signed out at once. The sign-in form tells what the server did, when the app knows it. */
export async function signOutEverywhere(auth: Auth): Promise<void> {
    const { isEnded } = await signOutOf(auth, { everywhere: true })
    tellAtSignIn(auth, (await isEnded) ? ENDED : NOT_ENDED)
}
