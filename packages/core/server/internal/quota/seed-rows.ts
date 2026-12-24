import type { SeedContext } from '@ferrobase/client/seed'
import { entryOf } from '@tinycld/core/server/internal/quota/usage'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'

const GB = 2 ** 30

/** Two packages that do not exist. A total is larger than the sum of its users: a package also stores shared data. */
const TOTALS = { widgets: 8 * GB, gadgets: 3 * GB }

const LEAVER = 'leaver@tinycld.org'

const PASSWORD = 'TestUser1234!'

const USE = [
    { email: 'collaborator@tinycld.org', package: 'widgets', bytes: 4 * GB },
    { email: 'collaborator@tinycld.org', package: 'gadgets', bytes: 2 * GB },
    { email: 'user@tinycld.org', package: 'widgets', bytes: GB },
    { email: LEAVER, package: 'gadgets', bytes: GB },
]

const putCounter = (ctx: SeedContext, pkg: string, user: string | null, bytes: number) =>
    ctx.put('core/storage_usage', {
        id: ctx.id(`storage-${entryOf(pkg, user)}`),
        entry: entryOf(pkg, user),
        package: pkg,
        user,
        bytes,
    })

/** With the three accounts of each environment, the list of the storage has 60 users: more than its page of 50. */
const PERSONS = 57

/** More users than one page of the list, for the environment `test-many-users`. Person 01 uses the most. */
export async function seedManyUsers(ctx: SeedContext) {
    const bytesOf = (index: number) => (PERSONS + 1 - index) * 2 ** 20
    let total = 0
    for (let index = 1; index <= PERSONS; index++) {
        total += bytesOf(index)
        const number = String(index).padStart(2, '0')
        const { id } = await ctx.users.create({
            email: `person${number}@tinycld.org`,
            name: `Person ${number}`,
            role: 'member',
            password: PASSWORD,
        })
        await putCounter(ctx, 'widgets', id, bytesOf(index))
    }
    await putCounter(ctx, 'widgets', null, total)
}

/**
 * Counters of the storage and a limit, for the environment `test-storage`. No client writes a counter, and core alone
 * stores nothing that counts.
 */
export async function seedStorage(ctx: SeedContext) {
    // A spec deletes this user
    await ctx.users.create({
        email: LEAVER,
        username: 'leaver',
        name: 'Storage Leaver',
        role: 'member',
        password: PASSWORD,
    })
    for (const [pkg, bytes] of Object.entries(TOTALS)) await putCounter(ctx, pkg, null, bytes)
    for (const { email, package: pkg, bytes } of USE) {
        const user = await ctx.users.get(email)
        if (user === null) throw new Error(`the seed made no user ${email}`)
        await putCounter(ctx, pkg, user.id, bytes)
    }
    // After the counters, because it refuses the one that is over it. Two decimals of GB do not hold this number.
    await ctx.put('core/settings', {
        id: ctx.id('storage-limit'),
        ...STORAGE_LIMIT,
        value: 5_400_000_000,
    })
}
