import { useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import type { AccessLevel, PackageGrant } from '@tinycld/core/shared/internal/lib/package-access'

export type { AccessLevel, PackageGrant }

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
    const { state, levelOf } = useAccessFacts()
    return { access: levelOf(pkg), isReady: state === 'ready' }
}

export const usePkgAccess = (pkg: string): AccessLevel => usePkgAccessResult(pkg).access

/**
 * As `usePkgAccess`, with `shared` for a guest with no row: this user can use what people shared with them. Give them
 * no control that makes a thing of their own, and show the other write controls by the role of each share. A package
 * that gives `ofShares` to `guardPackageWrites` uses this.
 */
export function usePkgGrant(pkg: string): PackageGrant {
    return useAccessFacts().grantIn(pkg)
}
