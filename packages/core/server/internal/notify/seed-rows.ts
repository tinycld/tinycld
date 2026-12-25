import type { SeedContext } from '@ferrobase/client/seed'

/** More than the client writes at one time. */
export const MANY_UNREAD = 230

interface SeededNotification {
    title: string
    body?: string
    path?: string
    package?: string
    push_state?: 'not_delivered'
}

async function idOf(ctx: SeedContext, email: string) {
    const user = await ctx.users.get(email)
    if (user === null) throw new Error(`the seed made no user ${email}`)
    return user.id
}

/**
 * Notifications for the environment `test-notifications`: many for the member, and for the owner the ones that no client
 * can ask for. A client can ask for 60 in an hour, and the server refuses a path that is no page of the app.
 */
export async function seedNotifications(ctx: SeedContext) {
    const put = (user: string, key: string, at: `-${string}`, fields: SeededNotification) =>
        ctx.put('core/notifications', {
            id: ctx.id(`notification-${key}`),
            user,
            type: 'automation',
            package: 'core',
            is_read: false,
            is_dismissed: false,
            created_at: ctx.clock.at(at),
            ...fields,
        })

    const member = await idOf(ctx, 'collaborator@tinycld.org')
    for (let index = 1; index <= MANY_UNREAD; index++) {
        await put(member, `many-${index}`, `-${index}m`, { title: `Note ${index}` })
    }

    const owner = await idOf(ctx, 'user@tinycld.org')
    await put(owner, 'wrong-path', '-1h', {
        title: 'A path to another site',
        path: 'https://example.com/',
    })
    await put(owner, 'long', '-2h', { title: 'W'.repeat(200), body: 'word'.repeat(250) })
    // As the delivery writes it when each try failed
    await put(owner, 'lost', '-3h', { title: '', push_state: 'not_delivered' })
    await put(owner, 'gone', '-4h', { title: 'From an app that is gone', package: 'gone' })
}
