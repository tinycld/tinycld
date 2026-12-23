import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The seed modules in the engine of the server, in the seed of a feature package. Server code runs on UTC, also on a
// machine with another time zone, so a seed stores the same instants on each machine.

const ANCHOR = '2027-09-26'
// The days around each change of the clocks in 2027 in both zones, and one in winter and in summer
const CHANGES = { 3: [13, 14, 15], 4: [3, 4, 5], 9: [25, 26, 27], 11: [6, 7, 8] }
const DAYS = Object.entries({ 1: [15], 7: [15], ...CHANGES }).flatMap(([month, days]) =>
    days.map(day => ({ years: 0, month: Number(month), day }))
)

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
import { seedAnchorOf } from '../../lib/seed/seed-anchor'
import { seedInstant, seedToday } from '../../lib/seed/seed-dates'
export default defineSeed(async ctx => {
    const anchor = await seedAnchorOf(ctx)
    const id = ctx.id('instants')
    const value = ${JSON.stringify(DAYS)}.flatMap(day =>
        Array.from({ length: 24 }, (_, hour) => seedInstant({ ...day, hour }, anchor))
    )
    await ctx.put('core/settings', { id, app: 'widgets', name: 'instants', value })
    const [row] = await ctx.db.find('core/settings', { where: { id: { _eq: id } }, limit: 1 })
    // The server cuts a long line of the log
    for (const instant of row.value) {
        ctx.log.warn('widgets.seed', [anchor, instant, seedToday(new Date(instant))].join(' '))
    }
})
`

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'seed.ts': SEED })
})

afterAll(() => app.remove())

test.each([
    'Pacific/Auckland',
    'America/Los_Angeles',
])('the seed of a package stores UTC times on a machine in %s', zone => {
    const log = app.seed(zone, { FERROBASE_PKG_CORE_SEED_ANCHOR: ANCHOR, TZ: zone })
    const lines = [...log.matchAll(/message="(\S+) (\d+) (\S+)"/g)]
    const stored = lines.map(([, anchor, instant, day]) => ({
        anchor,
        time: new Date(Number(instant)).toISOString(),
        day,
    }))
    const pad = (value: number) => String(value).padStart(2, '0')
    const expected = DAYS.flatMap(({ month, day }) => {
        const text = `2027-${pad(month)}-${pad(day)}`
        return Array.from({ length: 24 }, (_, hour) => ({
            anchor: ANCHOR,
            time: `${text}T${pad(hour)}:00:00.000Z`,
            day: text,
        }))
    })
    expect(stored).toEqual(expected)
})
