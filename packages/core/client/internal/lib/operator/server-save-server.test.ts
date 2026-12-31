// The order of the writes of the screens of the server, against a real server: it checks each write with the stored
// values of its section, so a wrong order is a refusal.
import { createOperator, type Operator } from '@ferrobase/client/operator'
import { MAIL_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import {
    type FormValues,
    formValuesOf,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    createServerSave,
    operatorAccess,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

let server: TestServer
let operator: Operator

beforeAll(async () => {
    server = await startCoreServer()
    const { fetch } = await server.signIn({ role: 'owner' })
    operator = createOperator({ fetch })
})
afterAll(() => server?.stop())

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
