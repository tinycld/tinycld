import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    BACKUP_FIELDS,
    backupCheck,
} from '@tinycld/core/client/internal/components/settings/server-settings/backup-fields'
import { cronOf, scheduleOf } from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import {
    type FormValues,
    formValuesOf,
    planWrites,
    serverFormSchema,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { describe, expect, test } from 'vitest'

describe('the hours of a backup', () => {
    test.each([
        [undefined, { frequency: 'never', time: '03:00', day: '0' }],
        ['30 4 * * *', { frequency: 'day', time: '04:30', day: '0' }],
        ['0 23 * * 5', { frequency: 'week', time: '23:00', day: '5' }],
        ['0 1 * * 7', { frequency: 'week', time: '01:00', day: '0' }],
        ['*/15 * * * *', { frequency: 'other', time: '03:00', day: '0' }],
        ['0 3 1 * *', { frequency: 'other', time: '03:00', day: '0' }],
        ['70 3 * * *', { frequency: 'other', time: '03:00', day: '0' }],
    ])('of %s', (cron, schedule) => {
        expect(scheduleOf(cron)).toEqual(schedule)
    })

    test('give the cron text of the server', () => {
        expect(cronOf({ frequency: 'never', time: '03:00', day: '0' })).toBeUndefined()
        expect(cronOf({ frequency: 'day', time: '4:05', day: '3' })).toBe('5 4 * * *')
        expect(cronOf({ frequency: 'week', time: '23:30', day: '6' })).toBe('30 23 * * 6')
    })
})

function entry(key: string, value?: unknown): OperatorSetting {
    const isSet = value !== undefined
    return {
        ...{ key, value: isSet ? value : null, secret: false, set: isSet, writable: true },
        ...{ source: isSet ? 'database' : 'default', lock: null, pending: false },
        appliesAt: 'restart',
        stored: isSet ? { value, updatedAt: 1, updatedBy: 'u', ignored: false } : null,
    }
}

const entries = (values: Record<string, unknown> = {}) =>
    BACKUP_FIELDS.map(({ key }) => {
        const found = entry(key, values[key])
        // The server gives this default as the value in use
        const isDefaultKeep = key === 'backup.keep' && !found.set
        return isDefaultKeep ? { ...found, value: 7 } : found
    })

const plan = (stored: Record<string, unknown>, changes: FormValues) =>
    planWrites(BACKUP_FIELDS, entries(stored), changes).map(
        ({ key, action, value }) => [key, action, value] as const
    )

const S3: FormValues = {
    schedule: 'day',
    target: 's3',
    endpoint: 'https://s3.example.org',
    bucket: 'backups',
    accessKeyId: 'AK',
    secretAccessKey: 'SK',
}

describe('the writes of the backup form', () => {
    test('turn S3 on: the secret, the values, the target and last the hours', () => {
        expect(plan({}, S3).map(([key]) => key)).toEqual([
            'backup.s3.secretAccessKey',
            'backup.s3.endpoint',
            'backup.s3.bucket',
            'backup.s3.accessKeyId',
            'backup.target',
            'backup.schedule',
        ])
    })

    test('turn off: the hours and the target before the values that go', () => {
        const stored = {
            'backup.schedule': '0 3 * * *',
            'backup.target': 's3',
            'backup.s3.bucket': 'backups',
        }
        expect(plan(stored, { bucket: '', target: 'local', schedule: 'never' })).toEqual([
            ['backup.schedule', 'remove', undefined],
            ['backup.target', 'set', 'local'],
            ['backup.s3.bucket', 'remove', undefined],
        ])
    })

    test('write one cron text for a change of the time only', () => {
        expect(plan({ 'backup.schedule': '0 3 * * 2' }, { time: '05:15' })).toEqual([
            ['backup.schedule', 'set', '15 5 * * 2'],
        ])
    })

    test('write nothing for hours of another form that the user did not choose', () => {
        const stored = { 'backup.schedule': '*/15 * * * *' }
        expect(formValuesOf(BACKUP_FIELDS, entries(stored)).schedule).toBe('other')
        expect(plan(stored, { schedule: 'other', time: '05:00', keep: '7' })).toEqual([])
        expect(plan(stored, { schedule: 'day' })).toEqual([['backup.schedule', 'set', '0 3 * * *']])
    })

    test('write the path style as a boolean, with no place of a value that turns on', () => {
        expect(plan({}, { pathStyle: true, keep: '10' })).toEqual([
            ['backup.keep', 'set', 10],
            ['backup.s3.pathStyle', 'set', true],
        ])
    })
})

describe('the rules of the backup form', () => {
    const values = formValuesOf(BACKUP_FIELDS, entries())
    const issuesOf = (changes: FormValues) =>
        serverFormSchema(BACKUP_FIELDS, values, backupCheck)
            .safeParse({ ...values, ...changes })
            .error?.issues.map(({ path }) => path[0]) ?? []

    test('need a place, a bucket and an access key for S3', () => {
        expect(issuesOf({ target: 's3' })).toEqual(['endpoint', 'bucket', 'accessKeyId'])
        expect(issuesOf(S3)).toEqual([])
    })

    test('need a time for hours of ours', () => {
        expect(issuesOf({ schedule: 'day', time: '25:00' })).toEqual(['time'])
        expect(issuesOf({ schedule: 'never', time: '' })).toEqual([])
    })

    test.each(['0', '1001', '2.5', 'ten'])('refuse to keep %s sets', keep => {
        expect(issuesOf({ keep })).toEqual(['keep'])
    })
})
