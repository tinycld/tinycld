import { seedDay } from '../../lib/seed/seed-dates'
import { readSeedAnchor } from './harness/seed-anchor'
import { expect, seedAnchor, test } from './harness/test'

test('the database and the specs have the requested anchor, or one that is not older than a day', async ({
    server,
}) => {
    const requested = process.env.TINYCLD_SEED_ANCHOR
    // The day in UTC, where the seed runs. The day of this computer can be another one
    const today = new Date().toISOString().slice(0, 10)
    // A kept snapshot of the seed serves until the next midnight UTC, so it can be from the day before
    const expected = requested ? [requested] : [today, seedDay({ days: -1 }, today)]
    const stored = await readSeedAnchor(server)
    expect(expected).toContain(stored)
    expect(seedAnchor()).toBe(stored)
})
