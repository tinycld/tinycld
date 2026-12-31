import { TIME } from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import type { FormCheck, ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MAX_PREFIX_BYTES = 256

/** An empty input removes the value, so each rule takes no value too. */
const optional = (isGood: (text: string) => boolean, message: string) =>
    z.string().refine(value => value.trim() === '' || isGood(value.trim()), message)

const matches = (rule: RegExp) => (text: string) => rule.test(text)

export const BACKUP_FIELDS: readonly ServerField[] = [
    {
        name: 'schedule',
        key: 'backup.schedule',
        label: 'Hours (UTC)',
        kind: 'schedule',
        timeName: 'time',
        dayName: 'day',
    },
    {
        name: 'keep',
        key: 'backup.keep',
        label: 'Sets to keep',
        hint: 'The oldest sets go first. With no value: 7',
        kind: 'number',
        rule: optional(
            text => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 1000,
            'Write a number from 1 to 1000.'
        ),
    },
    {
        name: 'target',
        key: 'backup.target',
        label: 'Place',
        kind: 'choice',
        options: [
            { value: 'local', label: 'On the disk of the server' },
            { value: 's3', label: 'S3 storage' },
        ],
        fallback: 'local',
        onValue: 's3',
    },
    {
        name: 'endpoint',
        key: 'backup.s3.endpoint',
        label: 'S3 address',
        kind: 'text',
        rule: optional(
            matches(/^https?:\/\/[^\s/]+/),
            'Write a full address, such as https://s3.example.org.'
        ),
    },
    {
        name: 'region',
        key: 'backup.s3.region',
        label: 'S3 region',
        hint: 'With no value: us-east-1',
        kind: 'text',
        rule: optional(matches(/^[a-z0-9-]{1,32}$/), 'Write a region, such as us-east-1.'),
    },
    {
        name: 'bucket',
        key: 'backup.s3.bucket',
        label: 'S3 bucket',
        kind: 'text',
        rule: optional(
            text => text.length >= 3 && text.length <= 63,
            'Write a name of 3 to 63 characters.'
        ),
    },
    {
        name: 'prefix',
        key: 'backup.s3.prefix',
        label: 'S3 folder',
        hint: 'The path in the bucket. It can be empty.',
        kind: 'text',
        rule: optional(
            text => new TextEncoder().encode(text).length <= MAX_PREFIX_BYTES,
            'Write a shorter path.'
        ),
    },
    {
        name: 'pathStyle',
        key: 'backup.s3.pathStyle',
        label: 'Put the bucket in the path of the address',
        kind: 'switch',
        on: true,
        off: false,
        isPlain: true,
    },
    {
        name: 'accessKeyId',
        key: 'backup.s3.accessKeyId',
        label: 'S3 access key ID',
        kind: 'text',
        rule: optional(text => text.length <= 128, 'Write 128 characters or less.'),
    },
    {
        name: 'secretAccessKey',
        key: 'backup.s3.secretAccessKey',
        label: 'S3 secret access key',
        kind: 'secret',
        rule: z.string(),
    },
]

const S3_NEEDS = [
    ['endpoint', 'Write the address of the S3 service.'],
    ['bucket', 'Write the name of the bucket.'],
    ['accessKeyId', 'Write the access key ID.'],
] as const

export const backupCheck: FormCheck = (values, refuse) => {
    if (values.target === 's3') {
        for (const [name, message] of S3_NEEDS) {
            if (String(values[name]).trim() === '') refuse(name, message)
        }
    }
    const hasHours = values.schedule === 'day' || values.schedule === 'week'
    if (hasHours && !TIME.test(String(values.time).trim())) {
        refuse('time', 'Write a time from 00:00 to 23:59.')
    }
}
