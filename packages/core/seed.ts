import { defineSeed, type SeedUserInput } from '@ferrobase/client/seed'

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

const accountsOf = new Map([
    ['test', accounts],
    ['dev', accounts],
    // A server that nobody has set up
    ['firstrun', []],
])

export default defineSeed(async ctx => {
    const users = accountsOf.get(ctx.env)
    // A misspelled name must not start a server with no user
    if (!users) throw new Error(`the seed of core has no environment "${ctx.env}"`)
    for (const user of users) await ctx.users.create(user)
})
