import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The seed modules in the engine of the server, in the seed of a feature package. Its `Date` is not the one of Node:
// the constructor with local fields gives a wrong time near a change of the clocks, so only a real seed can test this.

const app = resolve(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')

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

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`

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

let scratch: string

beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'tinycld-seed-runtime-'))
    const copy = join(scratch, 'app')
    for (const path of ['package.json', 'lib/seed', 'packages/core']) {
        cpSync(join(app, path), join(copy, path), { recursive: true })
    }
    symlinkSync(join(app, 'node_modules'), join(copy, 'node_modules'))
    // `@ferrobase/client` is `link:../ferrobase/client`
    symlinkSync(resolve(app, '../ferrobase'), join(scratch, 'ferrobase'))
    for (const [path, text] of [
        ['packages/widgets/manifest.ts', MANIFEST],
        ['packages/widgets/seed.ts', SEED],
    ]) {
        mkdirSync(dirname(join(copy, path)), { recursive: true })
        writeFileSync(join(copy, path), text)
    }
})

afterAll(() => {
    rmSync(scratch, { recursive: true, force: true })
})

test.each(ZONES)('the seed of a package stores the right instants in $zone', ({
    zone,
    missing,
    becomes,
}) => {
    const args = ['--env', 'test', '--app', join(scratch, 'app'), '--data', join(scratch, zone)]
    mkdirSync(dirname(join(scratch, zone)), { recursive: true })
    const { status, stderr } = spawnSync(binary, ['seed', ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1',
            FERROBASE_PKG_CORE_SEED_ANCHOR: ANCHOR,
            TZ: zone,
        },
    })
    expect(status, stderr).toBe(0)
    const lines = [...stderr.matchAll(/message="(\S+) (\d+) (\S+)"/g)]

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
