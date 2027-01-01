import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    MAIL_FIELDS,
    mailCheck,
} from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import {
    formValuesOf,
    planWrites,
    type ServerField,
    serverFormSchema,
    storedValueOf,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { describe, expect, test } from 'vitest'

const text = z.string()

const FIELDS: readonly ServerField[] = [
    {
        ...{ name: 'sending', key: 'mail.transport', label: 'Send mail', kind: 'switch' },
        ...{ on: 'smtp', off: 'capture' },
    },
    { name: 'from', key: 'mail.from', label: 'Sender', kind: 'text', rule: text },
    {
        ...{ name: 'host', key: 'mail.smtp.host', label: 'Server', kind: 'text', rule: text },
        pairedWith: ['mail.smtp.security'],
    },
    { name: 'port', key: 'mail.smtp.port', label: 'Port', kind: 'number', rule: text },
    {
        ...{ name: 'security', key: 'mail.smtp.security', label: 'Security', kind: 'choice' },
        ...{ fallback: 'starttls', pairedWith: ['mail.smtp.host'] },
        options: [
            { value: 'starttls', label: 'STARTTLS' },
            { value: 'none', label: 'None' },
        ],
        order: { none: 1, starttls: -1 },
    },
    { name: 'password', key: 'mail.smtp.password', label: 'Password', kind: 'secret', rule: text },
]

function entry(key: string, over: Partial<OperatorSetting> = {}): OperatorSetting {
    return {
        ...{ key, value: null, secret: false, set: false, source: 'default', writable: true },
        ...{ lock: null, stored: null, pending: false, appliesAt: 'restart' },
        ...over,
    }
}

/** An entry with a stored value that the server uses. */
const stored = (key: string, value: unknown, over: Partial<OperatorSetting> = {}) =>
    entry(key, {
        ...{ value, set: true, source: 'database' },
        stored: { value, updatedAt: 1, updatedBy: 'u', ignored: false },
        ...over,
    })

const all = (...given: OperatorSetting[]) => {
    const found = new Map(given.map(one => [one.key, one]))
    return FIELDS.map(
        ({ key, kind }) => found.get(key) ?? entry(key, { secret: kind === 'secret' })
    )
}

const keysOf = (writes: readonly { key: string; action: string }[]) =>
    writes.map(({ key, action }) => `${action} ${key}`)

describe('the value of a setting', () => {
    test('is the stored one while the start used another', () => {
        const pending = stored('mail.from', 'old@example.org', {
            pending: true,
            stored: { value: 'new@example.org', updatedAt: 2, updatedBy: 'u', ignored: false },
        })
        expect(storedValueOf(pending)).toBe('new@example.org')
    })

    test('is absent after a removal that waits for a restart', () => {
        const removed = entry('mail.from', {
            value: 'old@example.org',
            source: 'database',
            pending: true,
        })
        expect(storedValueOf(removed)).toBeUndefined()
    })

    test('is the value in use for a locked key', () => {
        const locked = entry('mail.from', { value: 'env@example.org', lock: 'deployment' })
        expect(storedValueOf(locked)).toBe('env@example.org')
    })

    const ignored = (over: Partial<OperatorSetting> = {}) =>
        entry('mail.from', {
            value: 'used@example.org',
            source: 'packageJson',
            stored: { value: 'bad', updatedAt: 1, updatedBy: 'u', ignored: true },
            ...over,
        })

    test('is the stored one when the start left it out, for a user who can change it', () => {
        expect(storedValueOf(ignored())).toBe('bad')
        expect(storedValueOf(ignored({ writable: false }))).toBe('used@example.org')
    })

    test('is compared with the stored row, so the value in use can be stored', () => {
        const writes = planWrites(FIELDS, all(ignored()), { from: 'used@example.org' })
        expect(keysOf(writes)).toEqual(['set mail.from'])
    })

    test('shows a default in a choice and a switch, and no default in an input', () => {
        const values = formValuesOf(FIELDS, all(entry('mail.smtp.port', { value: 587 })))
        expect(values).toEqual({
            ...{ sending: false, from: '', host: '', port: '', security: 'starttls' },
            password: '',
        })
    })
})

describe('the rules of the inputs', () => {
    const issuesOf = (values: Record<string, string | boolean>, stored = values) =>
        serverFormSchema(MAIL_FIELDS, stored, mailCheck)
            .safeParse(values)
            .error?.issues.map(({ path }) => path[0]) ?? []
    const EMPTY = {
        ...{ sending: false, from: '', replyTo: '', host: '', port: '', security: 'starttls' },
        ...{ username: '', password: '' },
    }

    test('take an empty form and good values', () => {
        expect(issuesOf(EMPTY, {})).toEqual([])
        const good = {
            ...{ ...EMPTY, sending: true, from: 'Crew <crew@example.org>', port: '587' },
            ...{ replyTo: 'help@example.org', host: 'smtp.example.org', username: 'crew' },
        }
        expect(issuesOf(good, EMPTY)).toEqual([])
    })

    test('refuse a changed value that the server does not take', () => {
        const bad = {
            ...{ ...EMPTY, from: 'crew', replyTo: 'a@b.org, c@d.org', host: 'two words' },
            ...{ port: '70000' },
        }
        expect(issuesOf(bad, EMPTY)).toEqual(['from', 'replyTo', 'host', 'port'])
    })

    test.each([
        'Müller GmbH <info@example.org>',
        'Crew, the (best) <info@example.org>',
        'info@example.org',
    ])('take the sender %s', from => {
        expect(issuesOf({ ...EMPTY, from }, EMPTY)).toEqual([])
    })

    test.each([
        'info@müller.example.org',
        'Crew  two <info@example.org>',
        'Crew "A" <info@example.org>',
        'Crew\u200b <info@example.org>',
        `${'ü'.repeat(65)} <info@example.org>`,
    ])('refuse the sender %s', from => {
        expect(issuesOf({ ...EMPTY, from }, EMPTY)).toEqual(['from'])
    })

    test('keep a value that the form did not change', () => {
        expect(issuesOf({ ...EMPTY, from: 'set elsewhere' })).toEqual([])
    })

    test('need a sender and a server for sending, and this machine for no encryption', () => {
        expect(issuesOf({ ...EMPTY, sending: true }, EMPTY)).toEqual(['from', 'host'])
        const remote = { ...EMPTY, host: 'smtp.example.org', security: 'none' }
        expect(issuesOf(remote, EMPTY)).toEqual(['security'])
        expect(issuesOf({ ...remote, host: '127.0.0.1' }, EMPTY)).toEqual([])
    })
})

describe('the writes of a save', () => {
    test('are secrets, then values, and last the one that turns sending on', () => {
        const writes = planWrites(FIELDS, all(), {
            sending: true,
            from: 'a@example.org',
            host: 'smtp.example.org',
            port: '2525',
            password: 'secret',
        })
        expect(keysOf(writes)).toEqual([
            'secret mail.smtp.password',
            'set mail.from',
            'set mail.smtp.host',
            'set mail.smtp.port',
            'set mail.transport',
        ])
        expect(writes.map(({ value }) => value)).toEqual([
            ...['secret', 'a@example.org', 'smtp.example.org', 2525, 'smtp'],
        ])
    })

    test('turn sending off first, and remove an emptied value only when one is stored', () => {
        const entries = all(
            stored('mail.transport', 'smtp'),
            stored('mail.from', 'a@example.org'),
            entry('mail.smtp.host', { value: 'from.package', source: 'packageJson' })
        )
        const writes = planWrites(FIELDS, entries, { sending: false, from: ' ', host: '' })
        expect(keysOf(writes)).toEqual(['set mail.transport', 'remove mail.from'])
    })

    test('set the server before "no encryption", and encryption before the server', () => {
        const toNone = planWrites(FIELDS, all(), { security: 'none', host: 'localhost' })
        expect(keysOf(toNone)).toEqual(['set mail.smtp.host', 'set mail.smtp.security'])
        const fromNone = planWrites(
            FIELDS,
            all(stored('mail.smtp.security', 'none'), stored('mail.smtp.host', 'localhost')),
            { security: 'starttls', host: 'smtp.example.org' }
        )
        expect(keysOf(fromNone)).toEqual(['set mail.smtp.security', 'set mail.smtp.host'])
    })

    test('leave out what the server has, a default over nothing and a key with no control', () => {
        const entries = all(
            stored('mail.from', 'a@example.org'),
            entry('mail.smtp.host', { writable: false, lock: 'deployment', value: 'x' })
        )
        const writes = planWrites(FIELDS, entries, {
            sending: false,
            from: 'a@example.org',
            security: 'starttls',
            host: 'other',
            password: '',
        })
        expect(writes).toEqual([])
    })
})
