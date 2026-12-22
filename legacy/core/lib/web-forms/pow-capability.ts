import { Platform } from 'react-native'

/** In a browser, proof of work hashes with Web Crypto, which browsers give only to https (and localhost). */
export function canSolvePow(env: { isSecureContext?: boolean; subtle?: unknown }): boolean {
    return env.isSecureContext !== false && env.subtle !== undefined
}

/**
 * Whether this client could solve the proof of work. The native app hashes in
 * pure JS (see pow-solver), so it can. Check Platform, not window or document:
 * on native both exist (msrcrypto sets a global document) without crypto.subtle.
 */
export function browserCanSolvePow(): boolean {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return true
    return canSolvePow({
        isSecureContext: window.isSecureContext,
        subtle: globalThis.crypto?.subtle,
    })
}
