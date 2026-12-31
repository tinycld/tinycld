import { TIME } from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import type {
    FormCheck,
    FormValues,
    ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MAX_PREFIX_BYTES = 256

/** An empty input removes the value, so each rule takes no value too. */
const optional = (isGood: (text: string) => boolean, message: string) =>
    z.string().refine(value => value.trim() === '' || isGood(value.trim()), message)

const matches = (rule: RegExp) => (text: string) => rule.test(text)

// The rules of the S3 place are those of the server
const ENDPOINT = /^(https?):\/\/(\[[\da-f:.]+\]|[^\s/?#@:[\]]+)(:\d{1,5})?(\/[^\s?#]*)?$/i
const BUCKET = /^(?!.*\.\.)(?!(\d+\.){3}\d+$)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/
const SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/
const ACCESS_KEY_ID = /^[A-Za-z0-9_+=/.-]{1,128}$/

const hostOf = (endpoint: string) => ENDPOINT.exec(endpoint)?.[2]?.toLowerCase() ?? ''

const isThisMachine = (host: string) =>
    host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)

const isIpAddress = (host: string) => host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)

function isEndpoint(text: string) {
    const [, scheme] = ENDPOINT.exec(text) ?? []
    if (scheme === undefined) return false
    return scheme.toLowerCase() === 'https' || isThisMachine(hostOf(text))
}

const isPrefix = (text: string) =>
    new TextEncoder().encode(text).length <= MAX_PREFIX_BYTES &&
    text.split('/').every(segment => SEGMENT.test(segment))

const ADDRESS_KEYS = {
    endpoint: 'backup.s3.endpoint',
    bucket: 'backup.s3.bucket',
    pathStyle: 'backup.s3.pathStyle',
}

// The server checks the section with all its stored rows. In a save that changes the place or the
// hours, a dry run of another value would run on the rows that this save takes out of use.
const SWITCHES = ['backup.target', 'backup.schedule']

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
        pairedWith: SWITCHES,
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
            isEndpoint,
            'Write a full address, such as https://s3.example.org. “http” is only for this machine.'
        ),
        pairedWith: [ADDRESS_KEYS.bucket, ADDRESS_KEYS.pathStyle, ...SWITCHES],
    },
    {
        name: 'region',
        key: 'backup.s3.region',
        label: 'S3 region',
        hint: 'With no value: us-east-1',
        kind: 'text',
        rule: optional(matches(/^[a-z0-9-]{1,32}$/), 'Write a region, such as us-east-1.'),
        pairedWith: SWITCHES,
    },
    {
        name: 'bucket',
        key: 'backup.s3.bucket',
        label: 'S3 bucket',
        kind: 'text',
        rule: optional(
            matches(BUCKET),
            'Write 3 to 63 small letters, digits, dots or hyphens, with a letter or a digit at each end.'
        ),
        pairedWith: [ADDRESS_KEYS.endpoint, ADDRESS_KEYS.pathStyle, ...SWITCHES],
    },
    {
        name: 'prefix',
        key: 'backup.s3.prefix',
        label: 'S3 folder',
        hint: 'The path in the bucket. It can be empty.',
        kind: 'text',
        rule: optional(
            isPrefix,
            'Write names of letters, digits, dots, “_” or “-”, with “/” between them only.'
        ),
        pairedWith: SWITCHES,
    },
    {
        name: 'pathStyle',
        key: 'backup.s3.pathStyle',
        label: 'Put the bucket in the path of the address',
        kind: 'switch',
        on: true,
        off: false,
        isPlain: true,
        // A dot in the bucket and an IP address need it: it is on before them and off after them
        order: { true: -1, false: 1 },
        pairedWith: [ADDRESS_KEYS.endpoint, ADDRESS_KEYS.bucket, ...SWITCHES],
    },
    {
        name: 'accessKeyId',
        key: 'backup.s3.accessKeyId',
        label: 'S3 access key ID',
        kind: 'text',
        rule: optional(
            matches(ACCESS_KEY_ID),
            'Write 1 to 128 letters, digits or the signs _ + = / . -'
        ),
        pairedWith: SWITCHES,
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

/** The secrets without which the server refuses these values. */
export const backupSecrets = (values: FormValues) =>
    values.target === 's3' && values.schedule !== 'never' ? ['secretAccessKey'] : []

function checkPathStyle(values: FormValues, refuse: Parameters<FormCheck>[1]) {
    if (values.pathStyle === true) return
    if (String(values.bucket).includes('.')) {
        refuse('bucket', 'A name with a dot needs the bucket in the path of the address.')
    }
    if (isIpAddress(hostOf(String(values.endpoint).trim()))) {
        refuse('pathStyle', 'An IP address needs the bucket in the path of the address.')
    }
}

export const backupCheck: FormCheck = (values, refuse) => {
    if (values.target === 's3') {
        for (const [name, message] of S3_NEEDS) {
            if (String(values[name]).trim() === '') refuse(name, message)
        }
        checkPathStyle(values, refuse)
    }
    const hasHours = values.schedule === 'day' || values.schedule === 'week'
    if (hasHours && !TIME.test(String(values.time).trim())) {
        refuse('time', 'Write a time from 00:00 to 23:59.')
    }
}
