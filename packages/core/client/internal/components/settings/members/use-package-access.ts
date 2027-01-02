import { slot } from 'ferrobase:packages'
import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { isGone, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { usePackages } from '@tinycld/core/client/lib/packages'
import schema from '@tinycld/core/schema'
import {
    type AccessLevel,
    defaultAccessOf,
    grantOf,
    type PackageGrant,
} from '@tinycld/core/shared/internal/lib/package-access'

/** `default` is no row: the role then gives the level. */
export type AccessChoice = AccessLevel | 'default'

const useAccessRows = () => usePackage('core').collection(schema.org_pkg_access)

/** Each installed package, by its label, with the level that a manager chose for this person. */
export function useMemberPackages({ id, role }: { id: string; role?: string }) {
    const access = useAccessRows()
    const installed = usePackages()
    const { data, isReady, isLoadingError, isCrashed, collection } = useLiveQuery({
        queryKey: ['package-access', id],
        query: q => q.from({ row: access }).where(({ row }) => eq(row.user, id)),
    })
    const choices = new Map(data?.map(row => [row.pkg, row.access]))
    const takingShares = new Set(slot('core.guestShares').map(entry => entry.package))
    // A package with no shares gives a guest with no row nothing
    const defaultOf = (name: string): PackageGrant =>
        takingShares.has(name) ? grantOf(role) : defaultAccessOf(role)
    const packages = installed
        // Core is no app: there is no level for it
        .filter(({ name }) => name !== 'core')
        .map(({ name, nav }) => {
            const choice: AccessChoice = choices.get(name) ?? 'default'
            return { name, label: nav?.label ?? name, choice, defaultLevel: defaultOf(name) }
        })
        .sort((a, b) => a.label.localeCompare(b.label))
    const retry = () => {
        reloadQuery(access, collection).catch(error => logFailure('core.package-access', error))
    }
    return { packages, isReady, isError: isLoadingError || isCrashed, retry }
}

export type MemberPackage = ReturnType<typeof useMemberPackages>['packages'][number]

/** A failure shows a message. Call it only when the rows of the person are there. */
export function useSetPackageAccess(userId: string) {
    const access = useAccessRows()
    return useMutation({
        mutationFn: async ({ pkg, choice }: { pkg: string; choice: AccessChoice }) => {
            const row = [...access.values()].find(
                candidate => candidate.user === userId && candidate.pkg === pkg
            )
            if (choice === 'default') {
                // Another manager took it back already
                if (row) await saved(access.delete(row.id), isGone)
                return
            }
            await saved(
                row
                    ? access.update(row.id, draft => {
                          draft.access = choice
                      })
                    : access.insert({ id: newId(), user: userId, pkg, access: choice }),
                () => false
            )
        },
        onError: showRefusal('members.package-access', {
            rule_denied: 'You cannot change the access of this person.',
            conflict: 'Another manager changed this access. Look at the new value, then try again.',
            not_found:
                'Another manager changed this access. Look at the new value, then try again.',
        }),
    })
}
