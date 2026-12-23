import {
    guardPackageWrites,
    type PackageAccessDb,
    type PackageAccessHooks,
    packageAccessOf,
} from '@tinycld/core/server/pkgaccess'
import { expect, test } from 'vitest'

type Account = Awaited<ReturnType<PackageAccessDb['get']>>

/** A db where each user has this account and a row with `full`. */
const dbWith = (account: Account): PackageAccessDb => ({
    get: async () => account,
    find: async () => [{ access: 'full' }],
})

test('a user with a role gets the level of the row', async () => {
    const db = dbWith({ disabled: false, role: 'guest' })
    expect(await packageAccessOf(db, { id: 'u' }, 'widgets')).toBe('full')
})

// Ferrobase makes no user with a role that is not in `package.json`, but an app can remove a role from it
test.each<[string, Account]>([
    ['an empty role', { disabled: false, role: '' }],
    ['a role that is not known', { disabled: false, role: 'visitor' }],
    ['a hidden role', { disabled: false }],
    ['a hidden state', { role: 'owner' }],
    ['a disabled owner', { disabled: true, role: 'owner' }],
    ['no user', null],
])('%s gives none, also with a row', async (_case, account) => {
    expect(await packageAccessOf(dbWith(account), { id: 'u' }, 'widgets')).toBe('none')
})

function guardedBy(pkg: string, addresses: string[]) {
    const guarded: string[] = []
    const hooks: PackageAccessHooks = {
        guard(address, operation) {
            guarded.push(`${operation} ${address}`)
        },
    }
    guardPackageWrites({ hooks, reject: (_code, message) => new Error(message) }, pkg, addresses)
    return guarded
}

test('each write of each address has a guard', () => {
    expect(guardedBy('widgets', ['widgets/parts', 'widgets/tools'])).toEqual([
        'create widgets/parts',
        'update widgets/parts',
        'delete widgets/parts',
        'create widgets/tools',
        'update widgets/tools',
        'delete widgets/tools',
    ])
})

// The guard would read the level of a package that nobody can set
test.each([
    'widget',
    'widgets/',
    'core',
    '',
])('a package name "%s" that is not the one of the address is an error', pkg => {
    expect(() => guardedBy(pkg, ['widgets/parts'])).toThrow(
        `the package "${pkg}" cannot guard "widgets/parts"`
    )
})
