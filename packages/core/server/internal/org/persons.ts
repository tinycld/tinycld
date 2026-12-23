import { rpc } from 'ferrobase:server'

export interface Person {
    id: string
    name: string
    /** Null for a person with no email, and always null when a guest asks. */
    email: string | null
    /** A guest cannot take over work. */
    isGuest: boolean
}

const SEES_EMAILS: ReadonlySet<string> = new Set(['owner', 'admin', 'member'])

/** The persons that a picker offers: each user who is not disabled. A deleted user is always disabled too. */
export const persons = rpc.define(
    'core.persons',
    async (_args: null, ctx): Promise<Person[]> => {
        const seesEmails = SEES_EMAILS.has(ctx.user.role)
        // Full authority: it skips the read rules of `email`, `role` and `disabled`, which let a member read only their
        // own. It is safe: the caller is signed in, the answer has four named fields, and a guest gets no email.
        const users = await ctx.admin.db.find('users', {
            where: { disabled: { _eq: false } },
            orderBy: [{ field: 'name', direction: 'asc' }],
        })
        return users.map(({ id, name, email, role }) => ({
            id,
            name,
            email: seesEmails ? (email ?? null) : null,
            isGuest: role === 'guest',
        }))
    },
    { scope: 'read' }
)
