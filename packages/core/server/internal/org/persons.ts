import { channels, hooks, rpc } from 'ferrobase:server'

export interface Person {
    id: string
    name: string
    /** Null for a person with no email, and always null when a guest asks. */
    email: string | null
    /** A guest sees almost nothing, so a picker can mark this person or leave them out. */
    isGuest: boolean
}

const SEES_EMAILS: ReadonlySet<string> = new Set(['owner', 'admin', 'member'])

/**
 * The rows in memory at one time. A read gives whole rows, and `user-bounds.ts` keeps the texts of one below about 1,500
 * characters, and its metadata at 16 KiB and 500 values. A call has 16 MiB for the page, its answer as text and the page
 * before it. With the largest rows, a page of 54 passes and one of 55 ends the call (measured). An aggregate gives no
 * whole rows, but it cannot give `email`, which has a read rule.
 */
const PAGE = 40

const byName = (a: Person, b: Person) => {
    if (a.name === b.name) return 0
    return a.name < b.name ? -1 : 1
}

/**
 * The persons that a picker offers: each user who is not disabled. A deleted user is always disabled too.
 *
 * An answer of more than 1 MiB is refused (`result_too_large`). A person takes about 75 bytes, and the bytes of the name
 * and the email. So the limit is about 9,000 persons with short names, and fewer with long ones.
 */
export const persons = rpc.define(
    'core.persons',
    async (_args: null, ctx): Promise<Person[]> => {
        const seesEmails = SEES_EMAILS.has(ctx.user.role)
        // Full authority: it skips the read rules of `email`, `role` and `disabled`, which let a member read only their
        // own. It is safe: the caller is signed in, the answer has four named fields, and a guest gets no email.
        const { db } = ctx.admin
        const persons: Person[] = []
        for (let last = ''; ; ) {
            const page = await db.find('users', {
                where: { id: { _gt: last }, disabled: { _eq: false } },
                orderBy: [{ field: 'id', direction: 'asc' }],
                limit: PAGE,
            })
            for (const { id, name, email, role } of page) {
                persons.push({
                    id,
                    name,
                    email: seesEmails ? (email ?? null) : null,
                    isGuest: role === 'guest',
                })
            }
            const end = page.at(-1)
            if (end === undefined || page.length < PAGE) return persons.sort(byName)
            last = end.id
        }
    },
    { scope: 'read' }
)

// Tells the clients to call `core.persons` again. They cannot see the change in `users`: a member gets no event when the
// role, the email or the state of another user changes. The signal has no data, so each signed-in user may get it.
const CHANGED = 'core.personsChanged'
channels.define(CHANGED, { subscribe: 'signedIn' })

// A hook can run again for one change. That is safe: a second signal makes the clients read the same list again.
const signal = () => channels.publish(CHANGED, null)
// The writes of auth run these hooks too. A deleted user keeps the row, so that is an update.
hooks.after('users', 'create', signal)
hooks.after('users', 'update', signal)
hooks.after('users', 'delete', signal)
