import { outranks, type Role, rolesBelow } from '@tinycld/core/shared/lib/roles'
import { expect, test } from 'vitest'

test('a role outranks only the roles after it', () => {
    expect(outranks('owner', 'admin')).toBe(true)
    expect(outranks('admin', 'admin')).toBe(false)
    expect(outranks('member', 'admin')).toBe(false)
})

test('a role that is not known outranks nothing, and nothing outranks it', () => {
    expect(outranks('editor', 'guest')).toBe(false)
    expect(outranks('owner', 'editor')).toBe(false)
    expect(outranks(null, 'guest')).toBe(false)
})

test.each<[string | null, Role[]]>([
    ['owner', ['admin', 'member', 'guest']],
    ['admin', ['member', 'guest']],
    ['guest', []],
    [null, []],
])('%s gives the roles %j', (role, below) => {
    expect(rolesBelow(role)).toEqual(below)
})
