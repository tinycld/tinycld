import { isIsoDay, shortDay } from './dates'

// A date-time value is an instant as the server stores it ("2026-11-14 22:07:00.000Z").
// It shows as the day and the time on the reader's wall clock. Intl gives only the
// numbers; the words are core's own, as the day words are (dates.ts), because
// Hermes ships little locale data.

const INSTANT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/
// The names of UTC itself. The server's reader zone reads the same set as
// UTC, so the two never disagree on which reader is in UTC.
const UTC_ZONES: ReadonlySet<string> = new Set(['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT'])
const WALL_CLOCK_FIELDS = {
    year: { year: 'numeric' },
    month: { month: 'numeric' },
    day: { day: 'numeric' },
    hour: { hour: 'numeric', hourCycle: 'h23' },
    minute: { minute: 'numeric' },
} satisfies Record<string, Intl.DateTimeFormatOptions>
// Any day serves: a zone's generic name does not change with the season.
const REFERENCE_DAY = new Date(Date.UTC(2026, 0, 15))

type DeviceClock = { timeZone: string; hour12: boolean }
let deviceClock: DeviceClock | null = null

/**
 * Whether the device locale's clock is 12-hour, from Intl's resolved options. An
 * engine that leaves out hourCycle (some Hermes builds) may still give hour12; a
 * locale that gives neither reads 12-hour.
 */
export function isTwelveHour(
    resolved: Pick<Intl.ResolvedDateTimeFormatOptions, 'hourCycle' | 'hour12'>
): boolean {
    if (resolved.hourCycle) return resolved.hourCycle === 'h11' || resolved.hourCycle === 'h12'
    if (resolved.hour12 !== undefined) return resolved.hour12
    return true
}

// Read once per app start, so a cell, the header's zone line and the run
// request always name one zone.
function readDeviceClock(): DeviceClock {
    if (deviceClock) return deviceClock
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const resolved = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions()
    deviceClock = { timeZone, hour12: isTwelveHour(resolved) }
    return deviceClock
}

/** The reader's IANA time zone, as the run request sends it. */
export function readerTimeZone(): string {
    return readDeviceClock().timeZone
}

/** Whether the reader's clock is 12-hour, as the view's date-time cells show it. */
export function readerHour12(): boolean {
    return readDeviceClock().hour12
}

function isKnownZone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone })
        return true
    } catch {
        // Whatever an engine throws for a name it cannot use, the zone reads as unknown.
        return false
    }
}

type WallClockFormats = Record<keyof typeof WALL_CLOCK_FIELDS, Intl.DateTimeFormat>
const formatters = new Map<string, WallClockFormats>()

function makeWallClockFormats(timeZone: string): WallClockFormats {
    const make = (options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat('en-US', { ...options, timeZone })
    return {
        year: make(WALL_CLOCK_FIELDS.year),
        month: make(WALL_CLOCK_FIELDS.month),
        day: make(WALL_CLOCK_FIELDS.day),
        hour: make(WALL_CLOCK_FIELDS.hour),
        minute: make(WALL_CLOCK_FIELDS.minute),
    }
}

// A zone Intl does not know reads as UTC, as the server reads it, so the
// cells and the rows a filter keeps agree. The cache is keyed by the zone used, so
// unknown names never add entries.
function wallClockFormats(timeZone: string): WallClockFormats {
    const known = formatters.get(timeZone)
    if (known) return known
    const zone = isKnownZone(timeZone) ? timeZone : 'UTC'
    const cached = formatters.get(zone)
    if (cached) return cached
    const made = makeWallClockFormats(zone)
    formatters.set(zone, made)
    return made
}

// Each field comes from format() of a formatter for that field alone, not from
// formatToParts: Hermes (iOS and Android) has no DateTimeFormat formatToParts.
function wallClock(instant: Date, timeZone: string) {
    const formats = wallClockFormats(timeZone)
    return {
        year: Number.parseInt(formats.year.format(instant), 10),
        month: Number.parseInt(formats.month.format(instant), 10),
        day: Number.parseInt(formats.day.format(instant), 10),
        hour: hour24(formats.hour.format(instant)),
        minute: Number.parseInt(formats.minute.format(instant), 10),
    }
}

const pad = (n: number) => String(n).padStart(2, '0')

// The hour on a 24-hour clock, from an hour formatter's text ("16", "00"). An
// engine that ignores hourCycle answers with a day period ("4 PM"), which is read too.
export function hour24(text: string): number {
    const hour = Number.parseInt(text, 10)
    const period = /[ap]\.?\s?m/i.exec(text)?.[0]
    if (!period) return hour % 24
    return (hour % 12) + (/^p/i.test(period) ? 12 : 0)
}

/** The day ("2026-11-13") of an instant on the zone's wall clock. */
export function dayInZone(instant: Date, timeZone: string): string {
    return isoDay(wallClock(instant, timeZone))
}

function isoDay({ year, month, day }: { year: number; month: number; day: number }): string {
    return `${year}-${pad(month)}-${pad(day)}`
}

function clockText(hour: number, minute: string, hour12: boolean): string {
    if (!hour12) return `${pad(hour)}:${minute}`
    return `${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`
}

function instantOf(value: string): Date | null {
    if (!INSTANT.test(value)) return null
    const date = new Date(value.replace(' ', 'T'))
    return Number.isNaN(date.getTime()) ? null : date
}

/**
 * An instant as "Nov 14, 2026, 4:07 PM" (or "Nov 14, 2026, 16:07") on the zone's
 * wall clock. A bare day shows as the short day; any other text shows as it is.
 */
export function formatDateTime(value: string, timeZone: string, hour12: boolean): string {
    if (isIsoDay(value)) return shortDay(value)
    const instant = instantOf(value)
    if (!instant) return value
    const clock = wallClock(instant, timeZone)
    return `${shortDay(isoDay(clock))}, ${clockText(clock.hour, pad(clock.minute), hour12)}`
}

/**
 * A time zone as a run sends it, because the server has no zone data: each instant from which another offset holds, in
 * milliseconds since 1970, with that offset from UTC in minutes. The first entry is at 0.
 */
export type Zone = { name: string; changes: [fromMs: number, offsetMinutes: number][] }

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
const ZONE_END = Date.UTC(2100, 0, 1)
// Two changes of one zone are at least one week apart (Brazil, October 2000), so this step sees each of them
const ZONE_STEP = 5 * DAY_MS

const zones = new Map<string, Zone>()

/**
 * The offsets of a zone from 1970 to 2100. A zone that Intl does not know reads as UTC. The search takes some thousand
 * calls of Intl, so each zone is searched one time.
 */
export function zoneOf(name: string): Zone {
    const known = zones.get(name)
    if (known) return known
    const zone = { name, changes: offsetChanges(isKnownZone(name) ? name : 'UTC') }
    zones.set(name, zone)
    return zone
}

function offsetChanges(timeZone: string): Zone['changes'] {
    // One formatter with all fields: a search makes many calls, and the formatters of `wallClock` take five for each
    const format = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
    })
    const offsetAt = (instant: number) => {
        // "1/31/2026, 19:00": not formatToParts, which Hermes does not have
        const text = format.format(instant)
        const [month = 0, day = 0, year = 0, , minute = 0] = (text.match(/\d+/g) ?? []).map(Number)
        const hour = hour24(text.slice(text.lastIndexOf(',') + 1))
        const wall = Date.UTC(year, month - 1, day, hour, minute)
        // Some old offsets have seconds, and the server takes whole minutes
        return Math.round((wall - Math.floor(instant / MINUTE_MS) * MINUTE_MS) / MINUTE_MS)
    }
    let offset = offsetAt(0)
    const changes: Zone['changes'] = [[0, offset]]
    for (let at = ZONE_STEP; at < ZONE_END; at += ZONE_STEP) {
        const next = offsetAt(at)
        if (next === offset) continue
        let before = at - ZONE_STEP
        let after = at
        while (after - before > MINUTE_MS) {
            const middle = before + Math.floor((after - before) / 2 / MINUTE_MS) * MINUTE_MS
            if (offsetAt(middle) === offset) before = middle
            else after = middle
        }
        offset = next
        changes.push([after, offset])
    }
    return changes
}

// The offset of the last change at or before the instant; an instant before 1970 has the first offset.
function offsetOf({ changes }: Zone, instant: number): number {
    let low = 0
    let high = changes.length - 1
    while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if ((changes[middle]?.[0] ?? 0) <= instant) low = middle
        else high = middle - 1
    }
    return changes[low]?.[1] ?? 0
}

/**
 * The wall clock of an instant with the offsets of the request, for the server, which has no Intl. Null for a text that
 * is no instant.
 */
export function wallTimeAt(
    value: string,
    zone: Zone
): { day: string; hour: number; clock: string } | null {
    const instant = instantOf(value)
    if (!instant) return null
    const wall = new Date(instant.getTime() + offsetOf(zone, instant.getTime()) * MINUTE_MS)
    const day = isoDay({
        year: wall.getUTCFullYear(),
        month: wall.getUTCMonth() + 1,
        day: wall.getUTCDate(),
    })
    const hour = wall.getUTCHours()
    return { day, hour, clock: `${pad(hour)}:${pad(wall.getUTCMinutes())}` }
}

/** `formatDateTime` with the offsets of the request. */
export function formatDateTimeAt(value: string, zone: Zone, hour12: boolean): string {
    if (isIsoDay(value)) return shortDay(value)
    const wall = wallTimeAt(value, zone)
    if (!wall) return value
    return `${shortDay(wall.day)}, ${clockText(wall.hour, wall.clock.slice(3), hour12)}`
}

/** A date-time as a report cell shows it: in the reader's zone and hour cycle. */
export function dateTimeText(value: string, timeZone?: string): string {
    const clock = readDeviceClock()
    return formatDateTime(value, timeZone ?? clock.timeZone, clock.hour12)
}

function zoneName(timeZone: string, style: 'long' | 'longGeneric'): string | null {
    try {
        // format() gives "1/14/2026, Central Standard Time": the name follows the
        // last comma. Not formatToParts: Hermes has no DateTimeFormat formatToParts.
        const text = new Intl.DateTimeFormat('en-US', {
            timeZone,
            timeZoneName: style,
        }).format(REFERENCE_DAY)
        const name = text.split(', ').pop() ?? ''
        // A short name ("CST") or a GMT offset is not words; an engine that ignores
        // the style may answer with one.
        return name.includes(' ') && !name.startsWith('GMT') ? name : null
    } catch {
        // An engine without the generic style refuses it, with whatever error type it
        // uses; this runs in render, where a throw would crash the report.
        return null
    }
}

const zoneWords = new Map<string, string>()

/**
 * A zone in words for the header's line: "Central Time"; "UTC" for UTC and
 * for a zone Intl does not know; else the zone's city ("Chicago time"). Cached per
 * zone: the header asks on every render, and building formatters is slow on Hermes.
 */
export function timeZoneWords(timeZone = readerTimeZone()): string {
    const known = zoneWords.get(timeZone)
    if (known !== undefined) return known
    const words = wordsOfZone(timeZone)
    zoneWords.set(timeZone, words)
    return words
}

function wordsOfZone(timeZone: string): string {
    if (UTC_ZONES.has(timeZone) || !isKnownZone(timeZone)) return 'UTC'
    const generic = zoneName(timeZone, 'longGeneric')
    if (generic) return generic
    const long = zoneName(timeZone, 'long')
    if (long) return long.replace(' Standard ', ' ').replace(' Daylight ', ' ')
    const city = timeZone.split('/').pop() ?? timeZone
    return `${city.split('_').join(' ')} time`
}
