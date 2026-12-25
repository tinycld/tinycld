import type { SeedContext } from '@ferrobase/client/seed'

/**
 * A shipped report, for the environment `test-reports`. No client can write `shipped_key`. Other environments do not get
 * the row, so that no other spec sees it.
 */
export async function seedReports(ctx: SeedContext) {
    const owner = await ctx.users.get('user@tinycld.org')
    if (owner === null) throw new Error('the seed made no user user@tinycld.org')
    await ctx.put('core/reports', {
        id: ctx.id('shipped-report'),
        owner: owner.id,
        title: 'Shipped report',
        spec: { source: 'widgets.orders' },
        published: true,
        shipped_key: 'widgets.orders',
        updated: ctx.clock.at('-1d'),
    })
}
