import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    type UpdateSettings,
    type UpdateValues,
    updateSchema,
    updateValuesOf,
    updateWrites,
} from '@tinycld/core/client/internal/lib/operator/update-window'
import { describe, expect, test } from 'vitest'

const entry = (key: string, value: string, changes: Partial<OperatorSetting> = {}) => ({
    ...{ key, value, secret: false, set: false, source: 'default' as const },
    ...{ writable: true, lock: null, stored: null, pending: false, appliesAt: 'now' as const },
    ...changes,
})

const settings = (changes: UpdateSettings = {}): UpdateSettings => ({
    auto: entry('upgrades.auto', 'off'),
    window: entry('upgrades.window', '03:00-05:00'),
    timeZone: entry('upgrades.timeZone', 'UTC'),
    ...changes,
})

const values = (changes: Partial<UpdateValues> = {}): UpdateValues => ({
    auto: true,
    start: '03:00',
    end: '05:00',
    timeZone: 'Europe/Berlin',
    ...changes,
})

const problems = (given: UpdateValues, checks = { window: true, timeZone: true }) =>
    updateSchema(checks)
        .safeParse(given)
        .error?.issues.map(({ path }) => path[0]) ?? []

describe('the schema of the form', () => {
    test.each([
        ['a window', {}],
        ['a window of 60 minutes', { start: '03:00', end: '04:00' }],
        ['a window that passes midnight', { start: '23:30', end: '00:30' }],
    ])('takes %s', (_name, changes) => {
        expect(problems(values(changes))).toEqual([])
    })

    test.each([
        ['a time with one digit of the hour', { start: '3:00' }, 'start'],
        ['the hour 24', { end: '24:00' }, 'end'],
        ['a start that is the end', { start: '03:00', end: '03:00' }, 'end'],
        ['a window of 59 minutes', { start: '03:00', end: '03:59' }, 'end'],
        ['a window of 59 minutes over midnight', { start: '23:30', end: '00:29' }, 'end'],
        ['a zone that is not known', { timeZone: 'Europe/Nowhere' }, 'timeZone'],
        ['an offset for a zone', { timeZone: '+01:00' }, 'timeZone'],
        ['no zone', { timeZone: '' }, 'timeZone'],
    ])('refuses %s', (_name, changes, field) => {
        expect(problems(values(changes))).toEqual([field])
    })

    test('does not check a value that the user cannot change', () => {
        const given = values({ start: '03:00', end: '03:30', timeZone: '' })
        expect(problems(given, { window: false, timeZone: false })).toEqual([])
    })
})

describe('the values of the form', () => {
    test('has the zone of the device while nobody chose one and the updates are off', () => {
        expect(updateValuesOf(settings(), 'Europe/Berlin')).toEqual(values({ auto: false }))
    })

    test('has the zone of the server while the updates are on: that one is in use', () => {
        const on = settings({ auto: entry('upgrades.auto', 'on') })
        expect(updateValuesOf(on, 'Europe/Berlin').timeZone).toBe('UTC')
    })

    test('has a chosen zone', () => {
        const chosen = entry('upgrades.timeZone', 'Asia/Tokyo', { source: 'database' })
        const held = updateValuesOf(settings({ timeZone: chosen }), 'Europe/Berlin')
        expect(held.timeZone).toBe('Asia/Tokyo')
    })
})

describe('the writes of a save', () => {
    const write = (key: string, value: string) => ({ key, value })

    test('turns the updates on after the window and the zone', () => {
        const given = values({ start: '01:00', end: '02:30' })
        expect(updateWrites(settings(), given)).toEqual([
            write('upgrades.window', '01:00-02:30'),
            write('upgrades.timeZone', 'Europe/Berlin'),
            write('upgrades.auto', 'on'),
        ])
    })

    test('writes only what differs from the server', () => {
        const on = settings({ auto: entry('upgrades.auto', 'on') })
        expect(updateWrites(on, values({ timeZone: 'UTC' }))).toEqual([])
        expect(updateWrites(on, values({ timeZone: 'UTC', end: '06:00' }))).toEqual([
            write('upgrades.window', '03:00-06:00'),
        ])
    })

    test('turns the updates off first, so that no run sees a window that is half written', () => {
        const on = settings({ auto: entry('upgrades.auto', 'on') })
        const given = values({ auto: false, end: '06:00', timeZone: 'UTC' })
        expect(updateWrites(on, given)).toEqual([
            write('upgrades.auto', 'off'),
            write('upgrades.window', '03:00-06:00'),
        ])
    })

    test('writes no key that cannot be written', () => {
        const held = settings({
            window: entry('upgrades.window', '03:00-05:00', {
                writable: false,
                lock: 'deployment',
            }),
            timeZone: undefined,
        })
        expect(updateWrites(held, values({ end: '06:00' }))).toEqual([write('upgrades.auto', 'on')])
    })
})
