import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The seed modules in the engine of the server, in the seed of a feature package. Its `Date` is not the one of Node:
// the constructor with local fields gives a wrong time near a change of the clocks, so only a real seed can test this.

// The clocks of Auckland go forward on this day
const ANCHOR = '2027-09-26'
// The days around each change of the clocks in 2027 in both zones, and one in winter and in summer
const CHANGES = { 3: [13, 14, 15], 4: [3, 4, 5], 9: [25, 26, 27], 11: [6, 7, 8] }
const DAYS = Object.entries({ 1: [15], 7: [15], ...CHANGES }).flatMap(([month, days]) =>
    days.map(day => ({ years: 0, month: Number(month), day }))
)

// 02:00 does not exist on the day when the clocks go from 02:00 to 03:00
const ZONES = [
    { zone: 'Pacific/Auckland', missing: '2027-09-26 02:00', becomes: '2027-09-26 03:00' },
    { zone: 'America/Los_Angeles', missing: '2027-03-14 02:00', becomes: '2027-03-14 03:00' },
]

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

test.each(ZONES)('the seed of a package stores the right instants in $zone', ({
    zone,
    missing,
    becomes,
}) => {
    const log = app.seed(zone, { FERROBASE_PKG_CORE_SEED_ANCHOR: ANCHOR, TZ: zone })
    const lines = [...log.matchAll(/message="(\S+) (\d+) (\S+)"/g)]

    // The local time of an instant, from the data of `Intl` and not from the code under test
    const wall = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        dateStyle: 'short',
        timeStyle: 'short',
    })
    const pad = (value: number) => String(value).padStart(2, '0')
    const expected = DAYS.flatMap(({ month, day }) =>
        Array.from({ length: 24 }, (_, hour) => `2027-${pad(month)}-${pad(day)} ${pad(hour)}:00`)
    ).map(text => (text === missing ? becomes : text))
    const stored = lines.map(([, anchor, instant, localDay]) => ({
        anchor,
        time: wall.format(Number(instant)),
        localDay,
    }))
    expect(stored).toEqual(
        expected.map(time => ({ anchor: ANCHOR, time, localDay: time.slice(0, 10) }))
    )
})
