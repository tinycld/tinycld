import { FerrobaseError } from '@ferrobase/client'
import type { OperatorSetting } from '@ferrobase/client/operator'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { createServerSave, reportOf } from '@tinycld/core/client/internal/lib/operator/server-save'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { describe, expect, test } from 'vitest'

const rule = z.string()

const FIELDS: readonly ServerField[] = [
    {
        ...{ name: 'sending', key: 'mail.transport', label: 'Send mail', kind: 'switch' },
        ...{ on: 'smtp', off: 'capture' },
    },
    { name: 'from', key: 'mail.from', label: 'Sender', kind: 'text', rule },
    { name: 'host', key: 'mail.smtp.host', label: 'Server', kind: 'text', rule },
    { name: 'password', key: 'mail.smtp.password', label: 'Password', kind: 'secret', rule },
]

const CHANGES = {
    sending: true,
    from: 'a@example.org',
    host: 'smtp.example.org',
    password: 'the-secret',
}

interface Failure {
    write: string
    /** The server has the value, and the answer does not come. */
    isLost?: boolean
    error?: Error
}

function server() {
    const held = new Map<string, { value: unknown; updatedAt: number }>()
    const writes: string[] = []
    const checks: string[] = []
    const state = {
        held,
        writes,
        checks,
        isReadable: true,
        fails: undefined as Failure | undefined,
    }
    let clock = 0
    const entry = ({ key, kind }: ServerField): OperatorSetting => {
        const found = held.get(key)
        const secret = kind === 'secret'
        const value = secret ? null : (found?.value ?? null)
        return {
            ...{ key, secret, value, set: found !== undefined, writable: true, lock: null },
            ...{ source: found === undefined ? 'default' : 'database', pending: false },
            appliesAt: secret ? 'now' : 'restart',
            stored: found
                ? { value, updatedAt: found.updatedAt, updatedBy: 'u', ignored: false }
                : null,
        }
    }
    const access = {
        read: async () => {
            if (!state.isReadable) throw new Error('no answer to the read')
            return FIELDS.map(entry)
        },
        check: async ({ key }: { key: string }) => {
            checks.push(key)
        },
        write: async ({ key, value, action }: { key: string; value?: unknown; action: string }) => {
            const isFailure = state.fails?.write === key
            if (!isFailure || state.fails?.isLost) {
                clock += 1
                if (action === 'remove') held.delete(key)
                else held.set(key, { value, updatedAt: clock })
            }
            if (isFailure) throw state.fails?.error ?? new Error('the write failed')
            writes.push(key)
        },
    }
    const saveOf = (changes: Record<string, string | boolean> = CHANGES) =>
        createServerSave(access, { fields: FIELDS, changes })
    return { state, saveOf }
}

/** What the page says after a failed run, with a read after it. */
async function failedRun(save: ReturnType<ReturnType<typeof server>['saveOf']>) {
    await expect(save.run()).rejects.toThrow()
    const attempt = await save.attempt()
    return reportOf(attempt, attempt.after)
}

describe('a save of server settings', () => {
    test('writes in order and checks only a value that stands alone', async () => {
        const { state, saveOf } = server()
        await saveOf().run()
        expect(state.writes).toEqual([
            ...['mail.smtp.password', 'mail.from', 'mail.smtp.host', 'mail.transport'],
        ])
        expect(state.checks).toEqual(['mail.from', 'mail.smtp.host'])
    })

    test('after a failure in the middle, says which values and secrets are stored', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.smtp.host' }
        expect(await failedRun(saveOf())).toEqual({
            stored: ['Password', 'Sender'],
            missing: ['Server', 'Send mail'],
            inUse: ['Password'],
        })
    })

    test('a failure before the first write reports nothing', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.smtp.password' }
        expect(await failedRun(saveOf())).toBeNull()
    })

    test('a lost answer of the last write is a save that is done', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.transport', isLost: true }
        expect(await failedRun(saveOf())).toBe('done')
    })

    test('a lost answer of another write leaves the rest out', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.from', isLost: true }
        expect(await failedRun(saveOf())).toMatchObject({ stored: ['Password', 'Sender'] })
    })

    test('with no answer after the failure, the state is unknown until a later read', async () => {
        const { state, saveOf } = server()
        const save = saveOf()
        state.fails = { write: 'mail.smtp.host' }
        await expect(
            save.run().finally(() => {
                state.isReadable = false
            })
        ).rejects.toThrow()
        const attempt = await save.attempt()
        expect(attempt.after).toBeUndefined()
        expect(reportOf(attempt, attempt.after)).toBe('unknown')
    })

    test('a second run after a proof writes the rest, and no secret a second time', async () => {
        const { state, saveOf } = server()
        const save = saveOf()
        state.fails = {
            write: 'mail.from',
            error: new FerrobaseError('reauth_required', 'a proof'),
        }
        await expect(save.run()).rejects.toThrow('a proof')
        state.fails = undefined
        await save.run()
        expect(state.writes).toEqual([
            ...['mail.smtp.password', 'mail.from', 'mail.smtp.host', 'mail.transport'],
        ])
        const attempt = await save.attempt()
        expect(reportOf(attempt, attempt.after)).toBe('done')
    })

    test('after a cancelled proof, says what was stored before the dialog', async () => {
        const { state, saveOf } = server()
        state.fails = {
            write: 'mail.from',
            error: new FerrobaseError('reauth_cancelled', 'no proof'),
        }
        expect(await failedRun(saveOf())).toMatchObject({
            stored: ['Password'],
            inUse: ['Password'],
        })
    })

    test('takes only the changes of the user from a form with old values', async () => {
        const { state, saveOf } = server()
        const save = saveOf({ host: 'smtp.example.org' })
        // Another person changes the sender while the form is open
        state.held.set('mail.from', { value: 'other@example.org', updatedAt: 100 })
        await save.run()
        expect(state.writes).toEqual(['mail.smtp.host'])
        expect(state.held.get('mail.from')?.value).toBe('other@example.org')
    })

    test('keeps no secret in what it says about a failure', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.transport' }
        const save = saveOf()
        await expect(save.run()).rejects.toThrow()
        expect(JSON.stringify(await save.attempt())).not.toContain('the-secret')
    })
})
