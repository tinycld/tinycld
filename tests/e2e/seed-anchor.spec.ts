import { seedDay, seedToday } from '@tinycld/core/lib/seed-dates'
import { readSeedAnchor } from './harness/seed-anchor'
import { expect, seedAnchor, test } from './harness/test'

test('the anchor of the specs is the one that the database holds', async ({ server }) => {
    expect(await readSeedAnchor(server)).toBe(seedAnchor())
})

test('the anchor is the requested day, or it is not older than a day', () => {
    const requested = process.env.TINYCLD_SEED_ANCHOR
    const today = seedToday(new Date())
    // A kept snapshot of the seed serves until the next midnight UTC, so it can be from the day before
    const fresh = [today, seedDay({ days: -1 }, today)]
    expect(requested ? [requested] : fresh).toContain(seedAnchor())
})
