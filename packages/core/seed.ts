import { config } from 'ferrobase:server'
import { defineSeed, type SeedUserInput } from '@ferrobase/client/seed'
import { requestedSeedAnchor, storeSeedAnchor } from '../../lib/seed/seed-anchor'
import { seedToday } from '../../lib/seed/seed-dates'

// Only while the module loads is `Date` the time of the system. In the seed it is the clock of the setting `seed.clock`,
// and with `fixed` that is a day of 2026. Server code runs on UTC, so the anchor is the UTC day.
// The setting is `today` because the start of the clock is in the key of the kept snapshot of a seed: with `fixed`,
// a new test server or dev database would get the anchor of the first seed also weeks later.
const startedAt = new Date()

// The e2e helpers and the unit tests sign in with these values. They are test data, not secrets.
const accounts: SeedUserInput[] = [
    {
        email: 'user@tinycld.org',
        username: 'tester',
        name: 'Test User',
        role: 'owner',
        password: 'TestUser1234!',
    },
    // A member, not an owner: a spec that needs a second person must also see what a role refuses.
    {
        email: 'collaborator@tinycld.org',
        username: 'collaborator',
        name: 'Collaborator Tester',
        role: 'member',
        password: 'TestUser1234!',
    },
    {
        email: 'admin@tinycld.org',
        username: 'admin',
        name: 'Admin',
        role: 'owner',
        superuser: true,
        password: 'AdminPass1234!',
    },
]

function accountsOf(env: string): SeedUserInput[] {
    // A server that nobody has set up
    if (env === 'firstrun') return []
    // A package names an environment of its own `test-<word>`, so core needs no list of them
    if (env === 'test' || env === 'dev' || env.startsWith('test-')) return accounts
    // `demo` or `production` must not get accounts with a public password
    throw new Error(
        `the seed of core has no environment "${env}": use test, dev, firstrun or test-<word>`
    )
}

export default defineSeed(async ctx => {
    const users = accountsOf(ctx.env)
    if (users.length === 0) return
    // The passwords are public, so a database with users must not get these accounts. One that this seed filled
    // before has the first account, and it can also hold users that a developer made.
    if ((await ctx.users.get('user@tinycld.org')) === null) {
        const others = await ctx.users.list({ seeded: false, limit: 1 })
        if (others.length > 0) {
            throw new Error(
                'the seed of core does not add its test accounts to a database that has users'
            )
        }
    }
    for (const user of users) await ctx.users.create(user)
    await storeSeedAnchor(ctx, {
        requested: requestedSeedAnchor(config.get('seedAnchor')),
        today: seedToday(startedAt),
    })
})
