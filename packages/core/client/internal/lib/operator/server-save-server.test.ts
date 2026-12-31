// The order of the writes of the screens of the server, against a real server: it checks each write with the stored
// values of its section, so a wrong order is a refusal.
import { createOperator, type Operator } from '@ferrobase/client/operator'
import { BACKUP_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/backup-fields'
import { MAIL_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import {
    type FormValues,
    formValuesOf,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    createServerSave,
    operatorAccess,
    removeUnused,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

let server: TestServer
let operator: Operator

beforeAll(async () => {
    // The backup key is a value of the environment only, and S3 with hours needs it. The server is a child process
    vi.stubEnv('FERROBASE_BACKUP_KEY', Buffer.alloc(32, 7).toString('base64url'))
    server = await startCoreServer()
    const { fetch } = await server.signIn({ role: 'owner' })
    operator = createOperator({ fetch })
})
afterAll(() => {
    vi.unstubAllEnvs()
    return server?.stop()
})

const entryOf = async (key: string) =>
    (await operator.settings()).keys.find(found => found.key === key)

const save = (changes: FormValues) =>
    createServerSave(
        operatorAccess(work => work(operator)),
        { fields: MAIL_FIELDS, changes }
    ).run()

const values = async () => formValuesOf(MAIL_FIELDS, (await operator.settings()).keys)

const codeOf = (call: Promise<unknown>) =>
    call.then(
        () => 'ok',
        (error: { code: string }) => error.code
    )

describe('settings of core on a real server', () => {
    test('an owner writes and removes the address of error reports and the environment', async () => {
        const writes = [
            ['pkg.core.sentryDsn', 'https://abc@o1.ingest.sentry.io/42'],
            ['pkg.core.environment', 'staging'],
        ] as const
        for (const [key, value] of writes) {
            expect(await entryOf(key), key).toMatchObject({ writable: true, lock: null })
            expect(await operator.setSetting(key, value)).toMatchObject({ pending: true })
            expect((await entryOf(key))?.stored?.value).toBe(value)
            expect(await operator.removeSetting(key)).toMatchObject({ removed: true })
        }
    })

    test('an owner sets, replaces and removes the key of the classifier, with no restart', async () => {
        const key = 'pkg.core.classifierApiKey'
        expect(await entryOf(key)).toMatchObject({ secret: true, writable: true, set: false })
        expect(await operator.setSetting(key, 'first')).toMatchObject({ appliesAt: 'now' })
        expect(await entryOf(key)).toMatchObject({ set: true, value: null })
        await operator.setSetting(key, 'second')
        await operator.removeSetting(key)
        expect(await entryOf(key)).toMatchObject({ set: false })
    })
})

describe('backups on a real server', () => {
    const saveBackup = (changes: FormValues) =>
        createServerSave(
            operatorAccess(work => work(operator)),
            {
                fields: BACKUP_FIELDS,
                changes,
            }
        ).run()
    const S3 = {
        schedule: 'day',
        time: '02:30',
        target: 's3',
        endpoint: 'https://s3.example.org',
        bucket: 'crew-backups',
        accessKeyId: 'AKEXAMPLE',
        secretAccessKey: 'first-secret',
    }

    test('each key of the screen is writable for an owner', async () => {
        for (const { key } of BACKUP_FIELDS) {
            expect(await entryOf(key), key).toMatchObject({ writable: true, lock: null })
        }
    })

    test('the server refuses S3 with nothing else', async () => {
        expect(await codeOf(operator.setSetting('backup.target', 's3'))).toBe('invalid_value')
    })

    test('turns S3 with hours on, with all values in one save', async () => {
        await saveBackup(S3)
        expect((await entryOf('backup.schedule'))?.stored?.value).toBe('30 2 * * *')
        expect((await entryOf('backup.target'))?.stored?.value).toBe('s3')
        expect(await entryOf('backup.s3.secretAccessKey')).toMatchObject({ set: true })
    })

    test('refuses to remove the S3 secret while hours use it', async () => {
        const removal = operator.removeSetting('backup.s3.secretAccessKey')
        expect(await codeOf(removal)).toBe('invalid_value')
    })

    test('changes the hours, the count and the path style', async () => {
        await saveBackup({ schedule: 'week', day: '6', keep: '30', pathStyle: true })
        expect((await entryOf('backup.schedule'))?.stored?.value).toBe('30 2 * * 6')
        expect((await entryOf('backup.keep'))?.stored?.value).toBe(30)
        expect((await entryOf('backup.s3.pathStyle'))?.stored?.value).toBe(true)
    })

    test('turns off and empties the values in one save', async () => {
        await saveBackup({
            ...{ schedule: 'never', target: 'local', endpoint: '', bucket: '' },
            ...{ accessKeyId: '', keep: '', pathStyle: false },
        })
        expect((await entryOf('backup.schedule'))?.stored).toBeNull()
        expect((await entryOf('backup.s3.bucket'))?.stored).toBeNull()
        await operator.removeSetting('backup.s3.secretAccessKey')
        expect(await entryOf('backup.s3.secretAccessKey')).toMatchObject({ set: false })
    })

    test('refuses hours for S3 with no secret, and names the absent key', async () => {
        await saveBackup({ ...S3, schedule: 'never', secretAccessKey: '' })
        const refusal = await operator.setSetting('backup.schedule', '0 3 * * *').then(
            () => undefined,
            (error: Error) => error.message
        )
        expect(refusal).toMatch(/ backup\.s3\.secretAccessKey needs_other_key$/)
    })

    const stored = async (key: string) => (await entryOf(`backup.s3.${key}`))?.stored?.value

    test('turns the path style on with a dotted bucket, and off with another', async () => {
        await saveBackup({ bucket: 'crew.backups', pathStyle: true })
        expect(await stored('bucket')).toBe('crew.backups')
        await saveBackup({ bucket: 'crew-backups', pathStyle: false })
        expect(await stored('pathStyle')).toBe(false)
        await saveBackup({ endpoint: 'https://10.0.0.1:9000', pathStyle: true })
        expect(await stored('endpoint')).toBe('https://10.0.0.1:9000')
        await saveBackup({ endpoint: 'https://s3.example.org', pathStyle: false })
        expect(await stored('pathStyle')).toBe(false)
    })

    test('takes a value that only the disk permits, in the save that leaves S3', async () => {
        await saveBackup({ target: 'local', bucket: 'crew.backups' })
        expect((await entryOf('backup.target'))?.stored?.value).toBe('local')
        expect(await stored('bucket')).toBe('crew.backups')
    })

    // The rows here are in use, so the server checks each removal: a wrong order is a refusal.
    // `server-restart.test.ts` has the rows that a start left out
    test('takes the removals in their order while the section passes its check', async () => {
        await saveBackup({ ...S3, bucket: 'crew-backups' })
        const access = operatorAccess(work => work(operator))
        const marked = async () =>
            (await access.read()).map(found =>
                found.stored ? { ...found, stored: { ...found.stored, ignored: true } } : found
            )
        await removeUnused({ ...access, read: marked }, BACKUP_FIELDS)
        const left = (await operator.settings()).keys.filter(
            ({ key, stored }) => key.startsWith('backup.') && stored !== null
        )
        expect(left).toEqual([])
    })

    // So each browser test of the list gives the answer in place of the server
    test('a test server does not give the list of the sets', async () => {
        expect(await codeOf(operator.backups('target'))).toBe('unavailable_here')
    })
})

describe('installed apps on a real server', () => {
    test('an owner reads the packages and a page of the history', async () => {
        const { packages, server: found } = await operator.packages()
        expect(found.version).toMatch(/^\d+\./)
        expect(packages.map(({ name }) => name)).toContain('core')
        expect(packages[0]?.grants.granted).toMatchObject({ sql: expect.any(Boolean) })
        expect(await operator.packageOps({ limit: 2 })).toMatchObject({ ops: [] })
    })
})

describe('mail sending on a real server', () => {
    test('each key of the screen is writable for an owner', async () => {
        for (const { key } of MAIL_FIELDS) {
            expect(await entryOf(key), key).toMatchObject({ writable: true, lock: null })
        }
    })

    test('the server refuses sending with nothing else', async () => {
        expect(await codeOf(operator.setSetting('mail.transport', 'smtp'))).toBe('invalid_value')
    })

    test('turns sending on, with all values in one save', async () => {
        await save({
            sending: true,
            from: 'Crew <crew@example.org>',
            replyTo: 'help@example.org',
            host: 'smtp.example.org',
            port: '2525',
            security: 'tls',
            username: 'crew',
            password: 'first-password',
        })
        expect(await values()).toMatchObject({ sending: true, host: 'smtp.example.org' })
        expect(await entryOf('mail.smtp.password')).toMatchObject({ set: true, value: null })
        expect(await entryOf('mail.transport')).toMatchObject({ pending: true })
    })

    test('changes to a server on this machine with no encryption, and back', async () => {
        await save({ security: 'none', host: 'localhost' })
        expect(await values()).toMatchObject({ security: 'none', host: 'localhost' })
        await save({ security: 'starttls', host: 'smtp.example.org' })
        expect(await values()).toMatchObject({ security: 'starttls', host: 'smtp.example.org' })
    })

    test('turns sending off and empties the values in one save', async () => {
        await save({ sending: false, from: '', host: '', port: '', username: '', replyTo: '' })
        expect(await values()).toMatchObject({ sending: false, from: '', host: '', port: '' })
        expect((await entryOf('mail.smtp.host'))?.stored).toBeNull()
    })

    test('removes a secret, and replaces one with a new time', async () => {
        await operator.removeSetting('mail.smtp.password')
        expect(await entryOf('mail.smtp.password')).toMatchObject({ set: false, stored: null })
        await save({ password: 'second-password' })
        const first = (await entryOf('mail.smtp.password'))?.stored?.updatedAt
        await save({ password: 'third-password' })
        expect((await entryOf('mail.smtp.password'))?.stored?.updatedAt).toBeGreaterThan(
            Number(first)
        )
    })
})
