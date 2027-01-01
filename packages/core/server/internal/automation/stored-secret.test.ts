import type { Db } from 'ferrobase:server'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import { addEntries } from '@tinycld/core/server/internal/automation/entries'
import { secretOfAction, withoutText } from '@tinycld/core/server/internal/automation/stored-secret'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { postWebhook } from '@tinycld/core/server/internal/automation/webhook'
import { SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import { CORE_AUTOMATION } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { beforeAll, describe, expect, test, vi } from 'vitest'

const base64 = (text: string) => Buffer.from(text).toString('base64')
const base64url = (text: string) => Buffer.from(text).toString('base64url')

test('no form of the secret stays in a text', () => {
    // It has a space at each end, characters of a regular expression, and `+`, `/` and `=` in its base64
    const secret = ' tóp "key"\'s (v?lue)!~~\u{1F511}>>??? '
    expect(base64(secret)).toMatch(/\+.*\/.*=$/)
    const trimmed = secret.trim()
    for (const [form, text] of Object.entries({
        plain: secret,
        trimmed,
        json: JSON.stringify(secret).slice(1, -1),
        'trimmed json': JSON.stringify(trimmed).slice(1, -1),
        url: encodeURIComponent(secret),
        'trimmed url': encodeURIComponent(trimmed),
        query: new URLSearchParams({ t: secret }).toString().slice(2),
        'trimmed query': new URLSearchParams({ t: trimmed }).toString().slice(2),
        base64: base64(secret),
        'base64 with no padding': base64(secret).replace(/=+$/, ''),
        base64url: base64url(secret),
        'trimmed base64': base64(trimmed),
        'trimmed base64 with no padding': base64(trimmed).replace(/=+$/, ''),
        'trimmed base64url': base64url(trimmed),
    })) {
        expect(withoutText(`<${text}> and <${text}>`, secret), form).toBe(
            '<[secret]> and <[secret]>'
        )
    }
})

test('a short secret does not change the text that takes its place', () => {
    expect(withoutText('no key', 'e')).toBe('no k[secret]y')
})

test('no secret, and one of only spaces, keep the words of the text', () => {
    expect(withoutText('no key', null)).toBe('no key')
    expect(withoutText('no key', '')).toBe('no key')
    expect(withoutText('no key', '  ')).toBe('no key')
})

test('a secret that is no correct Unicode', () => {
    expect(withoutText('a \uD800b c', '\uD800b')).toBe('a [secret] c')
})

describe('the secret of an action', () => {
    const ACTION = {
        uid: 'a',
        ref: 'core:post-webhook',
        params: { url: 'https://example.org', secret: SAVED_SECRET },
    }
    const LIVE = { id: 'ada', role: 'member', disabled: false, deleted: false }
    // As Ferrobase leaves the row
    const DELETED = { ...LIVE, role: '', disabled: true, deleted: true }

    beforeAll(() => {
        addEntries(
            'core',
            CORE_AUTOMATION,
            {
                server: {
                    hooks: { beforeCommit: vi.fn(), after: vi.fn() },
                    db: {},
                    rpc: { define: vi.fn() },
                } as never,
                schema: CORE_SHAPE,
                actions: { 'apply-label': { mayUseRecord: { label: async () => true } } },
            },
            { waiting: ['form-submitted'], sends: { 'post-webhook': postWebhook } }
        )
    })

    /** `onSecret` runs when the secret is read. */
    function secretFor(
        user: typeof LIVE,
        onSecret: (users: Map<string, typeof LIVE>) => void = () => {}
    ) {
        const users = new Map([['ada', user]])
        const rule = { id: 'rule', scope: 'personal', owner: 'ada', actions: [ACTION] } as const
        const db = {
            get: async () => rule,
            aggregate: aggregateUsers(() => [...users.values()]),
            async find() {
                onSecret(users)
                return [{ id: 's', rule: 'rule', action_uid: 'a', value: 's3cret' }]
            },
        } as unknown as Db
        const trigger = { ref: 'core:user-added' }
        return secretOfAction({ db, rule, owner: { id: 'ada' }, action: ACTION, trigger })
    }

    test('goes only to a rule whose owner is active', async () => {
        expect(await secretFor(LIVE)).toBe('s3cret')
        const refused = 'The author of this rule cannot use rules any more.'
        await expect(secretFor(DELETED)).rejects.toThrow(refused)
        await expect(secretFor({ ...LIVE, disabled: true })).rejects.toThrow(refused)
        await expect(secretFor({ ...LIVE, role: 'guest' })).rejects.toThrow(refused)
        // The delete commits while the step reads
        const deleted = secretFor(LIVE, users => users.set('ada', DELETED))
        await expect(deleted).rejects.toThrow(refused)
    })

    test('has no other reader', () => {
        const server = join(import.meta.dirname, '../..')
        // `ferrobase-fields.ts` is generated: it names each collection
        const isCode = (path: string) =>
            !/\.(test|d)\.ts$/.test(path) && path !== 'ferrobase-fields.ts'
        const readers = (text: string) =>
            globSync('**/*.ts', { cwd: server })
                .filter(isCode)
                .filter(path => readFileSync(join(server, path), 'utf8').includes(text))
                .map(path => path.replace('internal/automation/', ''))
                .sort()
        // `secrets.ts` stores and deletes, `deleted-owner.ts` deletes, and a seed stores
        expect(readers("'core/rule_secrets'")).toEqual([
            'deleted-owner.ts',
            'secrets.ts',
            'seed-rows.ts',
            'stored-secret.ts',
        ])
        // `secrets.ts` reads the rows itself, and looks only if an action has one
        expect(readers('ruleSecret(')).toEqual(['stored-secret.ts'])
        expect(readers('secretOfAction(')).toEqual(['run-action.ts', 'stored-secret.ts'])
    })
})
