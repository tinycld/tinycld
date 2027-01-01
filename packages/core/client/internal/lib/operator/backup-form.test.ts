import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    BACKUP_FIELDS,
    backupCheck,
    backupSecrets,
} from '@tinycld/core/client/internal/components/settings/server-settings/backup-fields'
import { cronOf, scheduleOf } from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import {
    type FormValues,
    formValuesOf,
    planWrites,
    secretFormSchema,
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
            ['backup.s3.pathStyle', 'set', true],
            ['backup.keep', 'set', 10],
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

    test.each([
        ['endpoint', 'http://s3.example.org'],
        ['endpoint', 'https://user@s3.example.org'],
        ['endpoint', 'https://s3.example.org?a=1'],
        ['endpoint', 'ftp://s3.example.org'],
        ['bucket', 'My_Bucket'],
        ['bucket', '-crew'],
        ['bucket', 'crew..backups'],
        ['bucket', '10.0.0.1'],
        ['prefix', '/a'],
        ['prefix', 'a/'],
        ['prefix', 'a//b'],
        ['prefix', 'a/../b'],
        ['accessKeyId', 'AK EY'],
    ])('refuse the %s "%s"', (name, value) => {
        expect(issuesOf({ [name]: value })).toEqual([name])
    })

    test.each([
        ['endpoint', 'http://localhost:9000'],
        ['endpoint', 'http://127.0.0.1:9000'],
        ['endpoint', 'http://[::1]:9000'],
        ['endpoint', 'https://s3.example.org/store'],
        ['prefix', 'a/b.c/d_e-f'],
        ['accessKeyId', 'AK+=/.-_1'],
    ])('take the %s "%s"', (name, value) => {
        expect(issuesOf({ [name]: value })).toEqual([])
    })

    test('need the path style for a dot in the bucket and for an IP address', () => {
        const dotted = { ...S3, bucket: 'crew.backups' }
        expect(issuesOf(dotted)).toEqual(['bucket'])
        expect(issuesOf({ ...dotted, pathStyle: true })).toEqual([])
        const numeric = { ...S3, endpoint: 'https://10.0.0.1:9000' }
        expect(issuesOf(numeric)).toEqual(['pathStyle'])
        expect(issuesOf({ ...numeric, pathStyle: true })).toEqual([])
    })
})

describe('the secrets that the backup form needs', () => {
    test('is the S3 secret for S3 with hours', () => {
        expect(backupSecrets({ target: 's3', schedule: 'day' })).toEqual(['secretAccessKey'])
        expect(backupSecrets({ target: 's3', schedule: 'other' })).toEqual(['secretAccessKey'])
        expect(backupSecrets({ target: 's3', schedule: 'never' })).toEqual([])
        expect(backupSecrets({ target: 'local', schedule: 'day' })).toEqual([])
    })

    const issuesOf = (missing: string[], secretAccessKey: string) =>
        secretFormSchema(missing)
            .safeParse({ secretAccessKey })
            .error?.issues.map(({ path, message }) => [path[0], message]) ?? []

    test('refuses an empty input of a secret that is not set', () => {
        expect(issuesOf(['secretAccessKey'], '')).toEqual([
            ['secretAccessKey', 'This value is necessary for another setting.'],
        ])
        expect(issuesOf(['secretAccessKey'], 'typed')).toEqual([])
        expect(issuesOf([], '')).toEqual([])
    })
})

describe('the order of the path style', () => {
    const keys = (stored: Record<string, unknown>, changes: FormValues) =>
        planWrites(BACKUP_FIELDS, entries(stored), changes).map(({ key }) => key)
    const ON = {
        'backup.target': 's3',
        'backup.s3.endpoint': 'https://s3.example.org',
        'backup.s3.bucket': 'backups',
    }
    const checked = (stored: Record<string, unknown>, changes: FormValues) =>
        planWrites(BACKUP_FIELDS, entries(stored), changes)
            .filter(({ isCheckable }) => isCheckable)
            .map(({ key }) => key)

    test('is on before the address and the bucket, and off after them', () => {
        const on = { bucket: 'a.b', endpoint: 'https://10.0.0.1', pathStyle: true }
        expect(keys(ON, on)).toEqual([
            'backup.s3.pathStyle',
            'backup.s3.endpoint',
            'backup.s3.bucket',
        ])
        const stored = { ...ON, 'backup.s3.bucket': 'a.b', 'backup.s3.pathStyle': true }
        expect(keys(stored, { bucket: 'ab-c', pathStyle: false })).toEqual([
            'backup.s3.bucket',
            'backup.s3.pathStyle',
        ])
    })

    test('has no dry run of any value in a save that turns S3 or the hours off', () => {
        const stored = { ...ON, 'backup.schedule': '0 3 * * *' }
        const others = { keep: '30', region: 'eu-1', prefix: 'a', accessKeyId: 'AK2' }
        expect(checked(stored, { ...others, target: 'local' })).toEqual([])
        expect(checked(stored, { ...others, schedule: 'never' })).toEqual([])
        expect(checked(stored, others)).toHaveLength(4)
    })

    test('has no dry run when more than one of these keys or the target changes', () => {
        expect(checked(ON, { bucket: 'other' })).toEqual(['backup.s3.bucket'])
        expect(checked(ON, { bucket: 'a.b', pathStyle: true })).toEqual([])
        expect(checked(ON, { bucket: 'a.b', target: 'local' })).toEqual([])
    })
})
