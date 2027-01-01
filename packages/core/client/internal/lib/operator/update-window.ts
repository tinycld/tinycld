// The form of the automatic updates and the writes that a save of it makes, for the screen of the settings and for the
// question of the setup.
import type { OperatorSetting } from '@ferrobase/client/operator'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { isKnownZone } from '@tinycld/core/shared/internal/reports/date-time'

export const UPDATE_KEYS = {
    auto: 'upgrades.auto',
    window: 'upgrades.window',
    timeZone: 'upgrades.timeZone',
} as const

/** The entries of the server. One that the user cannot read is absent. */
export type UpdateSettings = { readonly [K in keyof typeof UPDATE_KEYS]?: OperatorSetting }

export function updateSettingsOf(keys: readonly OperatorSetting[]): UpdateSettings {
    const find = (key: string) => keys.find(entry => entry.key === key)
    return {
        auto: find(UPDATE_KEYS.auto),
        window: find(UPDATE_KEYS.window),
        timeZone: find(UPDATE_KEYS.timeZone),
    }
}

export interface UpdateValues {
    auto: boolean
    start: string
    end: string
    timeZone: string
}

/** The server has no lower limit: an attempt in a very short time can find the server busy for all of it. */
const MIN_WINDOW_MINUTES = 60
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

/** The minutes from `start` to `end`, also over midnight. */
const lengthOf = (start: string, end: string) => (minutesOf(end) - minutesOf(start) + 1440) % 1440

/** An offset such as `+01:00` is a zone for `Intl`, and no IANA name. */
const isZoneName = (zone: string) => !/^[+-]/.test(zone) && isKnownZone(zone)

/**
 * The server takes a name only with its own letters, such as `Europe/Berlin`, and `Intl` takes it in any case. `Intl`
 * also turns some names into an old alias (`Asia/Kolkata` into `Asia/Calcutta`), so only its letters are taken.
 */
function canonicalZone(zone: string): string {
    if (!isKnownZone(zone)) return zone
    const known = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
    return known.toLowerCase() === zone.toLowerCase() ? known : zone
}

/**
 * Only a value that the user can change is checked: another one must not stop the save. `stored` are the values of the
 * server. While the updates stay off, one that did not change is not checked, so a value that was set elsewhere never
 * stops the user from turning them off.
 */
export function updateSchema(checks: { window: boolean; timeZone: boolean }, stored: UpdateValues) {
    return z
        .object({
            auto: z.boolean(),
            start: z.string().trim(),
            end: z.string().trim(),
            timeZone: z.string().trim(),
        })
        .superRefine(({ auto, start, end, timeZone }, context) => {
            const refuse = (path: keyof UpdateValues, message: string) =>
                context.addIssue({ code: 'custom', path: [path], message })
            const isZoneInUse = auto || timeZone !== stored.timeZone
            if (checks.timeZone && isZoneInUse && !isZoneName(timeZone)) {
                refuse('timeZone', 'Write a time zone, such as Europe/Berlin.')
            }
            const isWindowInUse = auto || start !== stored.start || end !== stored.end
            if (!checks.window || !isWindowInUse) return
            const wrong = 'Write the time as HH:MM, such as 03:00.'
            if (!TIME.test(start)) refuse('start', wrong)
            if (!TIME.test(end)) refuse('end', wrong)
            if (!TIME.test(start) || !TIME.test(end)) return
            if (start === end) refuse('end', 'The end must not be the start.')
            else if (lengthOf(start, end) < MIN_WINDOW_MINUTES) {
                refuse('end', `The time must be ${MIN_WINDOW_MINUTES} minutes or more.`)
            }
        })
}

const textOf = (entry: OperatorSetting | undefined) =>
    typeof entry?.value === 'string' ? entry.value : ''

/**
 * The values that the form shows. While nobody chose a zone and no update runs, it is the zone of the device, which a
 * save writes. While the updates are on, the zone of the server is in use, so the form shows that one.
 */
export function updateValuesOf(settings: UpdateSettings, deviceZone: string): UpdateValues {
    const auto = textOf(settings.auto) === 'on'
    const [start = '', end = ''] = textOf(settings.window).split('-')
    const { timeZone } = settings
    const isUnchosen = timeZone?.source === 'default' && timeZone.writable && !auto
    return { auto, start, end, timeZone: isUnchosen ? deviceZone : textOf(timeZone) }
}

export interface SettingWrite {
    key: string
    value: string
}

function writeOf(entry: OperatorSetting | undefined, value: string): SettingWrite[] {
    const isChange = entry?.writable === true && entry.value !== value
    return isChange ? [{ key: entry.key, value }] : []
}

/**
 * The writes of the values that differ from the server, in the order that they must go out. Each write applies at once
 * and wakes the scheduler. So the switch goes on last and off first, and while it stays on with more than one other
 * change, it goes off for the time of the writes: no run sees a part of them, and a failed write leaves the updates off.
 */
export function updateWrites(settings: UpdateSettings, values: UpdateValues): SettingWrite[] {
    const auto = writeOf(settings.auto, values.auto ? 'on' : 'off')
    const zone = settings.timeZone
    const others = [
        ...writeOf(settings.window, `${values.start}-${values.end}`),
        ...(values.timeZone === zone?.value ? [] : writeOf(zone, canonicalZone(values.timeZone))),
    ]
    if (!values.auto) return [...auto, ...others]
    const isOn = settings.auto?.value === 'on' && settings.auto.writable
    if (!isOn || others.length < 2) return [...others, ...auto]
    const key = UPDATE_KEYS.auto
    return [{ key, value: 'off' }, ...others, { key, value: 'on' }]
}
