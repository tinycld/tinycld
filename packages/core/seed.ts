import { defineSeed, type SeedContext, type SeedUserInput } from '@ferrobase/client/seed'
import { seedAutomation } from '@tinycld/core/server/internal/automation/seed-rows'
import { seedRules } from '@tinycld/core/server/internal/automation/seed-rules'
import { seedForms } from '@tinycld/core/server/internal/forms/seed-rows'
import { seedNotifications } from '@tinycld/core/server/internal/notify/seed-rows'
import { seedManyUsers, seedStorage } from '@tinycld/core/server/internal/quota/seed-rows'
import { ORG_ROW_ID } from '@tinycld/core/shared/internal/lib/org-row'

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
    // Only the first owner, who manages the server too: with a second person, the Team step of the setup is done
    if (env === 'test-setup-alone') return [{ ...accounts[0], superuser: true }]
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
    // These two have no row, so the setup steps open. A name keeps them closed for the other specs.
    if (!['test-setup', 'test-setup-alone'].includes(ctx.env)) await nameOrganization(ctx)
    if (ctx.env === 'test-forms') await seedForms(ctx)
    if (ctx.env === 'test-automation') await seedAutomation(ctx)
    if (ctx.env === 'test-rules') await seedRules(ctx)
    // Not in `test`: the tests of the reports count each report of that database
    if (ctx.env === 'test-reports-hub') await seedBrokenReport(ctx)
    if (ctx.env === 'test-avatar') await putAvatars(ctx)
    if (ctx.env === 'test-storage') await seedStorage(ctx)
    if (ctx.env === 'test-many-users') await seedManyUsers(ctx)
    if (ctx.env === 'test-notifications') await seedNotifications(ctx)
    if (ctx.env === 'test-many-labels') await seedManyLabels(ctx)
    if (ctx.env === 'test-large-group') await seedLargeGroup(ctx)
})

/** A group `Large crew` of `Crew 01` to `Crew 60`: more than one screen of its list shows. */
async function seedLargeGroup(ctx: SeedContext): Promise<void> {
    const group = ctx.id('large-crew')
    await ctx.put('user_groups', { id: group, name: 'Large crew', description: '' })
    for (let index = 1; index <= 60; index++) {
        const number = String(index).padStart(2, '0')
        const { id } = await ctx.users.create({
            email: `crew${number}@tinycld.org`,
            name: `Crew ${number}`,
            role: 'member',
            password: 'TestUser1234!',
        })
        await ctx.put('group_members', { id: ctx.id(`crew-${number}`), group_id: group, user: id })
    }
}

/**
 * A report whose source no package has, for `tests/e2e/reports-shell.spec.ts`. The server marks it as broken when it
 * builds the reports.
 */
async function seedBrokenReport(ctx: SeedContext): Promise<void> {
    const owner = await ctx.users.get('user@tinycld.org')
    if (owner === null) throw new Error('the seed made no user user@tinycld.org')
    const source = 'salesstub.gone'
    await ctx.put('core/reports', {
        id: ctx.id('broken-report'),
        owner: owner.id,
        title: 'Broken report',
        spec: { version: 4, source, columns: [{ id: 'name', path: [{ field: 'name' }] }] },
        updated: ctx.clock.at('-1d'),
    })
}

/** Shared labels, `Label 001` to `Label 300`: far more than one screen of the list shows. */
async function seedManyLabels(ctx: SeedContext): Promise<void> {
    for (let index = 1; index <= 300; index++) {
        const name = `Label ${String(index).padStart(3, '0')}`
        const id = ctx.id(name)
        await ctx.put('core/labels', { id, name, color: '#4A86E8', scope: 'shared', user: null })
    }
}

/**
 * Makes the row only when there is none, so a name that a person chose stays. Not with `ctx.put`: it sets a row of the
 * seed back, refuses a row of another environment, and deletes a row that a later run does not put.
 */
async function nameOrganization(ctx: SeedContext): Promise<void> {
    if ((await ctx.db.get('core/org_branding', ORG_ROW_ID)) !== null) return
    const logo = ctx.env === 'test-branding' ? await putLogo(ctx) : null
    await ctx.db.create('core/org_branding', { id: ORG_ROW_ID, name: 'Test Organization', ...logo })
}

const putAsset = async (ctx: SeedContext, name: string, type: string) => {
    const { id } = await ctx.files.put(await ctx.assets.read(name), { name, type })
    return id
}

// `avatar.png` has four squares of one color each. The crop shows only the one at the top right.
const TOP_RIGHT = '{"x":1,"y":0,"zoom":2,"aspect":1}'

const putLogo = async (ctx: SeedContext) => ({
    logo: await putAsset(ctx, 'avatar.png', 'image/png'),
    logo_crop: TOP_RIGHT,
})

/** An avatar in each of its states, for `tests/e2e/avatar.spec.ts`. No other spec sees them. */
async function putAvatars(ctx: SeedContext): Promise<void> {
    const put = async (email: string, avatar: Record<string, string>) => {
        const user = await ctx.users.get(email)
        if (user === null) throw new Error(`the seed made no user ${email}`)
        await ctx.put('users', { id: user.id, ...avatar })
    }
    await put('user@tinycld.org', {
        avatar: await putAsset(ctx, 'avatar.png', 'image/png'),
        avatar_crop: TOP_RIGHT,
    })
    // The server makes no thumbnail of an SVG
    await put('collaborator@tinycld.org', {
        avatar: await putAsset(ctx, 'avatar.svg', 'image/svg+xml'),
        avatar_color: 'teal',
    })
    await put('admin@tinycld.org', { avatar_emoji: '🦖', avatar_color: 'yellow' })
}
