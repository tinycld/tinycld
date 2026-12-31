import { FerrobaseError } from '@ferrobase/client'
import type { OperatorSetting } from '@ferrobase/client/operator'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    createServerSave,
    removeStored,
    removeUnused,
    reportOf,
} from '@tinycld/core/client/internal/lib/operator/server-save'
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
        locked: new Set<string>(),
        ignored: new Set<string>(),
    }
    let clock = 0
    const entry = ({ key, kind }: ServerField): OperatorSetting => {
        const found = held.get(key)
        const secret = kind === 'secret'
        const value = secret ? null : (found?.value ?? null)
        return {
            ...{ key, secret, value, set: found !== undefined, writable: !state.locked.has(key) },
            lock: state.locked.has(key) ? 'deployment' : null,
            ...{ source: found === undefined ? 'default' : 'database', pending: false },
            appliesAt: secret ? 'now' : 'restart',
            stored: found
                ? {
                      ...{ value, updatedAt: found.updatedAt, updatedBy: 'u' },
                      ignored: state.ignored.has(key),
                  }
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
    return { state, saveOf, access }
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
            unknown: [],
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

    test('a second run after a proof writes the rest, and the secret again', async () => {
        const { state, saveOf } = server()
        const save = saveOf()
        state.fails = {
            write: 'mail.from',
            error: new FerrobaseError('reauth_required', 'a proof'),
        }
        await expect(save.run()).rejects.toThrow('a proof')
        state.fails = undefined
        await save.run()
        // Only a write of this save proves that the stored secret is the one of this user
        expect(state.writes).toEqual([
            ...['mail.smtp.password', 'mail.smtp.password'],
            ...['mail.from', 'mail.smtp.host', 'mail.transport'],
        ])
        const attempt = await save.attempt()
        expect(reportOf(attempt, attempt.after)).toBe('done')
    })

    test('a secret of another device during the proof is replaced', async () => {
        const { state, saveOf } = server()
        const save = saveOf()
        state.fails = {
            write: 'mail.smtp.password',
            error: new FerrobaseError('reauth_required', 'a proof'),
        }
        await expect(save.run()).rejects.toThrow('a proof')
        state.held.set('mail.smtp.password', { value: 'of-another', updatedAt: 100 })
        state.fails = undefined
        await save.run()
        expect(state.held.get('mail.smtp.password')?.value).toBe('the-secret')
    })

    test('after a lost answer, the state of a secret is not known', async () => {
        const { state, saveOf } = server()
        state.fails = { write: 'mail.smtp.password', isLost: true }
        expect(await failedRun(saveOf({ password: 'the-secret' }))).toEqual({
            ...{ stored: [], missing: [], inUse: [] },
            unknown: ['Password'],
        })
    })

    test('says which secrets that need no restart it wrote', async () => {
        const { saveOf } = server()
        expect(await saveOf().run()).toEqual({ skipped: [], secretsInUse: ['Password'] })
    })

    test('says which changes it did not write, for a key that is locked now', async () => {
        const { state, saveOf } = server()
        state.locked.add('mail.from')
        expect(await saveOf().run()).toEqual({ skipped: ['Sender'], secretsInUse: ['Password'] })
        expect(state.writes).not.toContain('mail.from')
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

describe('the removal of the values that are not in use', () => {
    const holding = (...keys: string[]) => {
        const found = server()
        for (const key of keys) found.state.held.set(key, { value: 'x', updatedAt: 1 })
        return found
    }

    test('removes what turns sending on first, and no value that is in use', async () => {
        const all = ['mail.from', 'mail.smtp.host', 'mail.smtp.password', 'mail.transport']
        const { state, access } = holding(...all)
        for (const key of ['mail.from', 'mail.smtp.password', 'mail.transport']) {
            state.ignored.add(key)
        }
        await removeUnused(access, FIELDS)
        expect(state.writes).toEqual(['mail.transport', 'mail.from', 'mail.smtp.password'])
        expect([...state.held.keys()]).toEqual(['mail.smtp.host'])
    })

    test('leaves a key that the app cannot change', async () => {
        const { state, access } = holding('mail.from')
        state.ignored.add('mail.from')
        state.locked.add('mail.from')
        await removeUnused(access, FIELDS)
        expect(state.writes).toEqual([])
    })
})

describe('the removal of one stored secret', () => {
    const KEY = 'mail.smtp.password'
    const holding = () => {
        const found = server()
        found.state.held.set(KEY, { value: 'x', updatedAt: 1 })
        return found
    }

    test('is done when the answer is lost and the server has no value', async () => {
        const { state, access } = holding()
        state.fails = { write: KEY, isLost: true }
        await expect(removeStored(access, KEY)).resolves.toBeUndefined()
    })

    test('fails when the value is still there, or nobody knows', async () => {
        const { state, access } = holding()
        state.fails = { write: KEY, error: new Error('refused') }
        await expect(removeStored(access, KEY)).rejects.toThrow('refused')
        state.fails = { write: KEY, isLost: true }
        state.isReadable = false
        await expect(removeStored(access, KEY)).rejects.toThrow('the write failed')
    })
})
