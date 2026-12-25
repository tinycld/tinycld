import { useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import type { AccessLevel } from '@tinycld/core/shared/internal/lib/package-access'

export type { AccessLevel }

export interface PkgAccessResult {
    access: AccessLevel
    /**
     * False while the role and the rows of the user load. `access` is `none` in that time: wait for this before you say
     * that the user has no access.
     */
    isReady: boolean
}

/**
 * The level of the signed-in user in the package `pkg`, its name in the manifest, live. Use it to hide what the user
 * cannot use: the server refuses the writes. With no signed-in user, as on a public page, it is `none`.
 */
export function usePkgAccessResult(pkg: string): PkgAccessResult {
    const { isReady, levelOf } = useAccessFacts()
    return { access: levelOf(pkg), isReady }
}

export const usePkgAccess = (pkg: string): AccessLevel => usePkgAccessResult(pkg).access
