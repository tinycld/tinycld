import type { SeedContext } from '@ferrobase/client/seed'
import { entryOf } from '@tinycld/core/server/internal/quota/usage'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'

const GB = 2 ** 30

/** Two packages that do not exist. A total is larger than the sum of its users: a package also stores shared data. */
const TOTALS = { widgets: 8 * GB, gadgets: 3 * GB }

const LEAVER = 'leaver@tinycld.org'

const USE = [
    { email: 'collaborator@tinycld.org', package: 'widgets', bytes: 4 * GB },
    { email: 'collaborator@tinycld.org', package: 'gadgets', bytes: 2 * GB },
    { email: 'user@tinycld.org', package: 'widgets', bytes: GB },
    { email: LEAVER, package: 'gadgets', bytes: GB },
]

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
        password: 'TestUser1234!',
    })
    const putCounter = (pkg: string, user: string | null, bytes: number) =>
        ctx.put('core/storage_usage', {
            id: ctx.id(`storage-${entryOf(pkg, user)}`),
            entry: entryOf(pkg, user),
            package: pkg,
            user,
            bytes,
        })
    for (const [pkg, bytes] of Object.entries(TOTALS)) await putCounter(pkg, null, bytes)
    for (const { email, package: pkg, bytes } of USE) {
        const user = await ctx.users.get(email)
        if (user === null) throw new Error(`the seed made no user ${email}`)
        await putCounter(pkg, user.id, bytes)
    }
    // After the counters, because it refuses the one that is over it. Two decimals of GB do not hold this number.
    await ctx.put('core/settings', {
        id: ctx.id('storage-limit'),
        ...STORAGE_LIMIT,
        value: 5_400_000_000,
    })
}
