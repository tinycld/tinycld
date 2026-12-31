import type { OperatorSetting, SettingLock } from '@ferrobase/client/operator'
import {
    holdsGroup,
    lockTextOf,
    settingStateOf,
} from '@tinycld/core/client/internal/lib/operator/setting-state'
import { describe, expect, test } from 'vitest'

const entry = (writable: boolean, lock: SettingLock): OperatorSetting => ({
    key: 'upgrades.auto',
    value: 'off',
    secret: false,
    set: false,
    source: 'default',
    writable,
    lock,
    stored: null,
    pending: false,
    appliesAt: 'now',
})

test.each([
    ['not in the answer', undefined, 'absent', null],
    ['writable', entry(true, null), 'writable', null],
    [
        'set by the deployment',
        entry(false, 'deployment'),
        'deployment',
        'The configuration of the server sets this value. Change it there.',
    ],
    ['a key that is not writable', entry(false, 'notAllowed'), 'fixed', fixed()],
    ['set above the server', entry(false, 'supervisor'), 'fixed', fixed()],
    ['with no lock', entry(false, null), 'fixed', fixed()],
] as const)('an entry that is %s', (_name, setting, state, text) => {
    expect(settingStateOf(setting)).toBe(state)
    expect(lockTextOf(state)).toBe(text)
})

function fixed() {
    return 'This setting cannot be changed in the app.'
}

describe('holdsGroup', () => {
    test.each([
        ['the group itself', ['mfa'], 'mfa', true],
        ['each section of its family', ['settings:*'], 'settings:upgrades', true],
        ['one section', ['settings:upgrades'], 'settings:upgrades', true],
        ['another section', ['settings:mail'], 'settings:upgrades', false],
        ['another family', ['secrets:*'], 'settings:upgrades', false],
        ['one section, for all of them', ['settings:upgrades'], 'settings:*', false],
        ['no group', [], 'packages', false],
    ] as const)('%s', (_name, held, group, expected) => {
        expect(holdsGroup(held, group)).toBe(expected)
    })
})
