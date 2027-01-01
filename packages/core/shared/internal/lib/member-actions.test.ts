import {
    type ActingUser,
    type MemberActions,
    memberActions,
    type TargetUser,
} from '@tinycld/core/shared/internal/lib/member-actions'
import { expect, test } from 'vitest'

const user = (role: string, more: Partial<TargetUser> = {}): TargetUser => ({
    id: `the ${role}`,
    role,
    isSuperuser: false,
    state: 'active',
    ...more,
})
const me = (role: string, isSuperuser = false): ActingUser => ({ id: 'me', role, isSuperuser })

const NOTHING: MemberActions = {
    roles: [],
    canDisable: false,
    canEnable: false,
    canInviteAgain: false,
    canResetPassword: false,
    canResetMfa: false,
    canSignOut: false,
    canRemove: false,
}
const signInHelp = { canResetPassword: true, canResetMfa: true, canSignOut: true }
const onActive = { ...NOTHING, ...signInHelp, canDisable: true, canRemove: true }

test.each<[string, ActingUser, TargetUser, MemberActions]>([
    ['an owner, an admin', me('owner'), user('admin'), { ...onActive, roles: ['member', 'guest'] }],
    ['an owner, a guest', me('owner'), user('guest'), { ...onActive, roles: ['admin', 'member'] }],
    ['an owner, an owner', me('owner'), user('owner'), NOTHING],
    ['an admin, an owner', me('admin'), user('owner'), NOTHING],
    ['an admin, an admin', me('admin'), user('admin'), NOTHING],
    ['an admin, a member', me('admin'), user('member'), { ...onActive, roles: ['guest'] }],
    ['a member, a guest', me('member'), user('guest'), NOTHING],
    ['a guest, a member', me('guest'), user('member'), NOTHING],
    ['a role that is not known', me('editor'), user('guest'), NOTHING],
    ['an owner, a superuser below', me('owner'), user('member', { isSuperuser: true }), NOTHING],
    [
        'a superuser, an owner',
        me('member', true),
        user('owner'),
        { ...onActive, roles: ['admin', 'member', 'guest'] },
    ],
    [
        'a superuser, another superuser',
        me('owner', true),
        user('admin', { isSuperuser: true }),
        { ...onActive, roles: ['owner', 'member'] },
    ],
    [
        'a superuser, a superuser member',
        me('owner', true),
        user('member', { isSuperuser: true }),
        { ...onActive, roles: ['owner', 'admin'] },
    ],
])('%s', (_name, actor, target, actions) => {
    expect(memberActions(actor, target, 2)).toEqual(actions)
})

test('nobody has an action on the own account', () => {
    for (const actor of [me('owner'), me('owner', true), me('admin')]) {
        expect(memberActions(actor, { ...actor, state: 'active' }, 2)).toEqual(NOTHING)
    }
})

test('an account that an app signs in has the actions of an active one, and no invite', () => {
    const target = user('guest', { state: 'package' })
    expect(memberActions(me('owner'), target, 2)).toEqual({
        ...onActive,
        roles: ['admin', 'member'],
    })
})

test('the last owner keeps the role, and is not disabled or removed', () => {
    const superuser = me('admin', true)
    expect(memberActions(superuser, user('owner'), 1)).toEqual({ ...NOTHING, ...signInHelp })
    // An owner who is disabled, or who did not accept the invite, is not the one that the server keeps
    const disabled = memberActions(superuser, user('owner', { state: 'disabled' }), 1)
    expect(disabled).toMatchObject({ roles: ['admin', 'member', 'guest'], canRemove: true })
    const invited = memberActions(superuser, user('owner', { state: 'invited' }), 1)
    expect(invited).toMatchObject({ roles: ['admin', 'member', 'guest'], canDisable: true })
})

test('the state decides between disable and enable, and gives the help that is of use', () => {
    const roles = ['admin', 'guest']
    expect(memberActions(me('owner'), user('member', { state: 'disabled' }), 1)).toEqual({
        ...NOTHING,
        roles,
        canEnable: true,
        canRemove: true,
    })
    expect(memberActions(me('owner'), user('member', { state: 'invited' }), 1)).toEqual({
        ...NOTHING,
        roles,
        canDisable: true,
        canInviteAgain: true,
        canRemove: true,
    })
})

test('while the state is not known, nothing that depends on it shows', () => {
    expect(memberActions(me('owner'), user('member', { state: null }), 1)).toEqual({
        ...NOTHING,
        roles: ['admin', 'guest'],
        canDisable: true,
        canRemove: true,
    })
})
