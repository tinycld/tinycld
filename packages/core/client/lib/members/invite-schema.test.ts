import { inviteSchema } from '@tinycld/core/client/lib/members/invite-schema'
import { expect, test } from 'vitest'

const values = { name: ' Ann Arbor ', email: ' ann@example.com ', role: 'member' }

const messages = (
    input: object,
    options: Parameters<typeof inviteSchema>[0] = { isAtLimit: false }
) =>
    inviteSchema(options)
        .safeParse({ ...values, ...input })
        .error?.issues.map(({ path, message }) => [path[0], message])

test('it trims the name and the email', () => {
    expect(inviteSchema({ isAtLimit: false }).parse(values)).toEqual({
        name: 'Ann Arbor',
        email: 'ann@example.com',
        role: 'member',
    })
})

test('the name is optional, but the server must accept it', () => {
    expect(messages({ name: '' })).toBeUndefined()
    expect(messages({ name: 'x'.repeat(201) })).toEqual([['name', 'Use at most 200 characters']])
})

test('the email is necessary', () => {
    expect(messages({ email: '' })).toEqual([['email', 'Enter a valid email address']])
})

test('nobody gives the role owner', () => {
    expect(messages({ role: 'owner' })).toEqual([['role', 'Choose a role']])
})

test('at the seat limit, only a guest gets an invite', () => {
    const refusal = [['role', 'No seat is free. You can invite a guest.']]
    expect(messages({ role: 'member' }, { isAtLimit: true })).toEqual(refusal)
    expect(messages({ role: 'admin' }, { isAtLimit: true })).toEqual(refusal)
    expect(messages({ role: 'guest' }, { isAtLimit: true })).toBeUndefined()
})

test('a form that offers no guest refuses one, and does not name one at the seat limit', () => {
    const roles = ['member', 'admin'] as const
    expect(messages({ role: 'admin' }, { isAtLimit: false, roles })).toBeUndefined()
    expect(messages({ role: 'guest' }, { isAtLimit: false, roles })).toEqual([
        ['role', 'Choose a role'],
    ])
    expect(messages({ role: 'member' }, { isAtLimit: true, roles })).toEqual([
        ['role', 'No seat is free.'],
    ])
})
