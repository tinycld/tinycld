import { defineSeed } from '@ferrobase/client/seed'
import terms from '@tinycld/termsstub/terms'

// In these the owner did not decide yet: the start of the app asks, and the setup shows the terms. `firstrun` has no owner.
const UNDECIDED = ['firstrun', 'test-setup', 'test-terms']

/**
 * The owner declined the terms, so the package is closed and nothing asks about it: the other specs do not see it. An
 * acceptance is final, so a spec that accepts has a server of its own.
 */
export default defineSeed(async ctx => {
    if (UNDECIDED.includes(ctx.env)) return
    const owner = await ctx.users.get('user@tinycld.org')
    if (owner === null) throw new Error('the seed of core made no user user@tinycld.org')
    await ctx.put('core/terms_decisions', {
        id: ctx.id('declined'),
        package: 'termsstub',
        terms_version: terms.version,
        decision: 'declined',
        user: owner.id,
    })
})
