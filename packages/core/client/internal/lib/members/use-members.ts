import type { Auth } from '@ferrobase/client/auth'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { type AccountStep, useAccountStep } from '@tinycld/core/client/lib/auth'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd, logFailure } from '@tinycld/core/client/lib/errors'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { type MemberActions, memberActions } from '@tinycld/core/shared/internal/lib/member-actions'
import { isRole, ROLE_ORDER } from '@tinycld/core/shared/lib/roles'
import { useCallback, useEffect } from 'react'

const STATES_KEY = ['core', 'member-states']

type AdminUser = Awaited<ReturnType<Auth['admin']['users']>>['users'][number]
export type MemberState = AdminUser['state']

/** Each page is a call of its own: `accountStep` checks the user before each one. A deleted user is not in the answer. */
export async function readStates(accountStep: AccountStep, signal?: AbortSignal) {
    const states = new Map<string, AdminUser>()
    let after: string | undefined
    do {
        signal?.throwIfAborted()
        const from = after
        const page = await accountStep(auth => auth.admin.users({ after: from, limit: 100 }))
        for (const user of page.users) states.set(user.id, user)
        after = page.next ?? undefined
    } while (after !== undefined)
    return states
}

/** One more try: then the screen says that the states are absent, and the user has a button for the next one. */
const shouldTryAgain = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

const INVITE_CHECK_MS = 60_000

/**
 * The time to the next read of the states, or false for none. An accept can change no live field (`isOld`), so an open
 * invite needs reads. React Query makes none while the page is not in front.
 */
export const statesInterval = (
    states: ReadonlyMap<string, Pick<AdminUser, 'state'>> | undefined
): number | false =>
    [...(states?.values() ?? [])].some(({ state }) => state === 'invited') && INVITE_CHECK_MS

/** The persons who are not deleted, live, in no order. Use `useMembers` for a list that also shows the open invites. */
export function useMemberRows() {
    const users = useUsers()
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: rows,
    } = useLiveQuery({
        queryKey: ['member-rows'],
        query: q =>
            q
                .from({ user: users })
                .where(({ user }) => eq(user.deleted, false))
                .select(({ user }) => ({
                    id: user.id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    disabled: user.disabled,
                    email_verified: user.email_verified,
                    avatar: user.avatar,
                    avatar_crop: user.avatar_crop,
                    avatar_color: user.avatar_color,
                    avatar_emoji: user.avatar_emoji,
                })),
    })
    const retry = () => {
        reloadQuery(users, rows).catch(error => logFailure('core.members', error))
    }
    return { data, isReady, isError: isLoadingError || isCrashed, retry }
}

export type MemberRow = NonNullable<ReturnType<typeof useMemberRows>['data']>[number]

const NAMES = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

const rankOf = ({ role }: MemberRow) =>
    isRole(role) ? ROLE_ORDER.indexOf(role) : ROLE_ORDER.length

export type NamedMember = Pick<MemberRow, 'name' | 'email'>

/** What the lists show for a member: an invited person can have no name. */
export const memberName = ({ name, email }: NamedMember) => name || email || 'No name'

export const compareNames = (a: NamedMember, b: NamedMember) =>
    NAMES.compare(memberName(a), memberName(b))

const compareMembers = (a: MemberRow, b: MemberRow) => rankOf(a) - rankOf(b) || compareNames(a, b)

/**
 * Each change by a manager changes one of these fields, or adds the row. The accept of an invite does not always: it sets
 * `email_verified` only when the link had a mail to the address of the account, and the person can keep the name.
 */
const isOld = (row: MemberRow, answer: AdminUser | undefined) =>
    answer === undefined ||
    answer.name !== row.name ||
    answer.disabled !== row.disabled ||
    answer.emailVerified !== row.email_verified

/** `disabled` is live, and an old answer must not hide it. */
function stateOf(row: MemberRow, answer: AdminUser | undefined): MemberState | null {
    if (row.disabled) return 'disabled'
    if (answer === undefined || answer.state === 'disabled') return null
    return answer.state
}

/**
 * Reads the states again. For after an action that can change a state and no row. The promise ends when the answer is there,
 * and also when the read failed.
 */
export function useRefreshMemberStates() {
    const queryClient = useQueryClient()
    return useCallback(() => queryClient.invalidateQueries({ queryKey: STATES_KEY }), [queryClient])
}

/**
 * The members of the organization, live, in the order of the roles and then of the names. Only an owner or an admin can
 * use it.
 *
 * `users` does not say who has an open invite, so the state comes from the server in an answer that is not live. The hook
 * reads it again when a row changes, and each minute while an invite is open. `state` is null while it is not known: show
 * nothing then, and `retry` when `statesFailed` is true. With `hasStates` too, the states are those of an earlier read.
 * `isSuperuser` and `mfaEnrolled` come in the same answer, and `mfaEnrolled` is null after a read that failed.
 */
export function useMembers() {
    const accountStep = useAccountStep()
    const userId = useDb()?.userId
    const { data: rows, isReady, isError, retry: retryRows } = useMemberRows()
    const query = useQuery({
        queryKey: STATES_KEY,
        queryFn: ({ signal }) => readStates(accountStep, signal),
        retry: shouldTryAgain,
        refetchInterval: ({ state }) => statesInterval(state.data),
    })
    const { data: states, refetch } = query

    const sorted = [...(rows ?? [])].sort(compareMembers)
    const members = sorted.map(row => {
        const answer = states?.get(row.id)
        return {
            ...row,
            isSelf: row.id === userId,
            state: stateOf(row, answer),
            isSuperuser: answer?.superuser ?? null,
            /** The person has two-step verification. No live field tells a change, so an old answer is no fact. */
            mfaEnrolled: query.isError ? null : (answer?.mfaEnrolled ?? null),
        }
    })

    // One read for each set of changes: a row that the answer never explains must not start reads with no end
    const oldRows = states ? sorted.filter(row => isOld(row, states.get(row.id))) : []
    const changes = oldRows
        .map(({ id, name, disabled, email_verified }) =>
            [id, name, disabled, email_verified].join(' ')
        )
        .sort()
        .join('\n')
    useEffect(() => {
        if (changes !== '') void refetch()
    }, [changes, refetch])

    const retry = useCallback(() => void refetch(), [refetch])
    return {
        members,
        isReady,
        isError,
        hasStates: states !== undefined,
        statesFailed: query.isError || (states === undefined && query.errorUpdateCount > 0),
        /** Reads the states again. */
        retry,
        /** Reads the persons again, after `isError`. */
        retryRows,
    }
}

export type Member = ReturnType<typeof useMembers>['members'][number]

/**
 * What the signed-in user can do with `member`, or null while the server did not tell who is a superuser. The roles are
 * live, so an action goes away at once when one of the two persons gets another role.
 */
export function actionsOn(member: Member, members: readonly Member[]): MemberActions | null {
    const me = members.find(({ isSelf }) => isSelf)
    if (me === undefined || me.isSuperuser === null || member.isSuperuser === null) return null
    const owners = members.filter(({ role, state }) => role === 'owner' && state === 'active')
    return memberActions(
        { id: me.id, role: me.role, isSuperuser: me.isSuperuser },
        { ...member, isSuperuser: member.isSuperuser },
        owners.length
    )
}
