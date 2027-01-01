import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import {
    type MissingReads,
    readMissing,
    useMissingRead,
} from '@tinycld/core/client/internal/lib/missing-reads'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'
import appUsers from '@tinycld/core/schema/users'
import {
    type AccessLevel,
    grantOf,
    hasEachPackage,
    type PackageGrant,
} from '@tinycld/core/shared/internal/lib/package-access'
import { useCallback, useMemo } from 'react'

const USERS = { collection: appUsers.users }
const ACCESS_ROWS = { package: 'core', collection: schema.org_pkg_access }

/**
 * What the app knows about the levels. No limit of time ends `loading`, and no app opens before `ready`. A part of the
 * app that waits for `ready` shows the failure, and the retry is `retryMissingAccess`.
 */
export type AccessState = 'loading' | 'failed' | 'ready'

/**
 * The levels of the user of the screen in the packages, live. During an impersonation that is the person whom the
 * administrator works as. Not `useCurrentRole`: the gate of a package also renders above `DataProvider`, where nobody is
 * signed in.
 */
export function useAccessFacts() {
    const db = useDb()
    const users = db?.context.collection(USERS)
    const rows = db?.context.collection(ACCESS_ROWS)
    const userId = db?.userId
    const account = useLiveQuery({
        queryKey: ['package-access-role', userId ?? null],
        query: q => users && q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
    })
    // Read for each role: a new read at a change of the role would close the open page for that time
    const chosen = useLiveQuery({
        queryKey: ['package-access-rows', userId ?? null],
        query: q => rows && q.from({ row: rows }).where(({ row }) => eq(row.user, userId)),
    })

    const role = account.data?.[0]?.role
    const hasRole = account.isReady && !account.isLoadingError && !account.isCrashed
    const hasRows = chosen.isReady && !chosen.isLoadingError && !chosen.isCrashed
    const hasUser = db !== null
    // An owner and an admin need no row
    const isReady = !hasUser || (hasRole && (hasEachPackage(role) || hasRows))
    const hasFailed =
        account.isLoadingError || account.isCrashed || chosen.isLoadingError || chosen.isCrashed
    const unreadyState = hasFailed ? 'failed' : 'loading'
    const state: AccessState = isReady ? 'ready' : unreadyState

    useMissingRead(missingReads, {
        source: users,
        query: account.collection,
        isReady: !hasUser || hasRole,
    })
    useMissingRead(missingReads, {
        source: rows,
        query: chosen.collection,
        isReady: !hasUser || hasRows,
    })

    const levels = useMemo(
        () => new Map(chosen.data?.map(row => [row.pkg, row.access])),
        [chosen.data]
    )
    /** `none` while the level is not known, and with no user. */
    const grantIn = useCallback(
        (name: string): PackageGrant =>
            hasUser && isReady ? grantOf(role, levels.get(name)) : 'none',
        [hasUser, isReady, role, levels]
    )
    /** As `grantIn`, with `none` for a guest with no row. */
    const levelOf = useCallback(
        (name: string): AccessLevel => {
            const grant = grantIn(name)
            return grant === 'shared' ? 'none' : grant
        },
        [grantIn]
    )

    return useMemo(() => ({ hasUser, state, levelOf, grantIn }), [hasUser, state, levelOf, grantIn])
}

const missingReads: MissingReads = new Set()

/** Reads again the role and the rows that did not load. */
export async function retryMissingAccess(): Promise<void> {
    try {
        await readMissing(missingReads)
    } catch (error) {
        logFailure('core.package-access', error)
    }
}
