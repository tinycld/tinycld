// The table of the operator groups is in `package.json`, and no code of the app names a role for an operator function.
// These tests read what a server makes of that table.
import { createOperator } from '@ferrobase/client/operator'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

async function operatorOf(role: 'owner' | 'admin' | 'member' | 'guest') {
    const { fetch } = await server.signIn({ role })
    return createOperator({ fetch })
}

const codeOf = (call: Promise<unknown>) =>
    call.then(
        () => 'ok',
        (error: { code: string }) => error.code
    )

test('an owner who does not manage the server reads and writes the settings', async () => {
    const operator = await operatorOf('owner')
    const { user, groups } = await operator.me()
    expect(user.superuser).toBe(false)
    // A group of each section stays as it is held, and is not one name for each section
    expect([...groups].sort()).toEqual(
        ['backups', 'grants', 'mfa', 'packages', 'secrets:*', 'settings:*'].sort()
    )
    const { keys } = await operator.settings()
    const auto = keys.find(({ key }) => key === 'upgrades.auto')
    expect(auto).toMatchObject({ value: 'off', writable: true, lock: null })

    await operator.setSetting('upgrades.auto', 'on')
    const after = await operator.settings()
    expect(after.keys.find(({ key }) => key === 'upgrades.auto')).toMatchObject({
        value: 'on',
        source: 'database',
    })
    await operator.setSetting('upgrades.auto', 'off')

    expect(await operator.setRequireMfa(false, { dryRun: true })).toEqual({
        requireMfa: false,
        dryRun: true,
    })
})

describe('who has no right to a function', () => {
    test('an admin has the backups only', async () => {
        const operator = await operatorOf('admin')
        expect((await operator.me()).groups).toEqual(['backups'])
        expect(await codeOf(operator.settings())).toBe('forbidden')
        expect(await codeOf(operator.setSetting('upgrades.auto', 'on'))).toBe('forbidden')
        expect(await codeOf(operator.mfa())).toBe('forbidden')
        expect(await codeOf(operator.setRequireMfa(true))).toBe('forbidden')
        expect(await codeOf(operator.packages())).toBe('forbidden')
    })

    test.each(['member', 'guest'] as const)('a %s has nothing', async role => {
        const operator = await operatorOf(role)
        expect((await operator.me()).groups).toEqual([])
        const calls = [
            operator.settings(),
            operator.setSetting('upgrades.auto', 'on'),
            operator.mfa(),
            operator.setRequireMfa(true),
            operator.packages(),
            operator.backups(),
        ]
        expect(await Promise.all(calls.map(codeOf))).toEqual(calls.map(() => 'forbidden'))
    })
})
