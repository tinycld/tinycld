import {
    CORE_NOTIFICATIONS,
    checkedNotificationTypes,
    notificationGroups,
} from '@tinycld/core/client/internal/lib/notify/groups'
import type { NotificationTypes } from '@tinycld/core/client/lib/notify/notification-types'
import { CORE_KINDS, SHARED_TYPE } from '@tinycld/core/server/internal/notify/kinds'
import { describe, expect, test } from 'vitest'

const ready = { type: 'gizmos_ready', label: 'Gizmos that are ready' }
const failed = { type: 'gizmos_failed', label: 'Gizmos that fail', isForAdministrators: true }
const gizmos = (...types: NotificationTypes['types']) => ({
    package: 'gizmos',
    label: 'Gizmos',
    types,
})
const labelsOf = (groups: { label: string }[]) => groups.map(({ label }) => label)

describe('notificationGroups', () => {
    test('the groups of the packages come first, and then the one of core', () => {
        const groups = notificationGroups([gizmos(ready)], true)
        expect(labelsOf(groups)).toEqual(['Gizmos', CORE_NOTIFICATIONS.label])
        expect(groups[0].types).toEqual([ready])
    })

    test('only an administrator sees a type for administrators', () => {
        const typesOf = (isAdmin: boolean) =>
            notificationGroups([gizmos(ready, failed)], isAdmin)[0].types
        expect(typesOf(true)).toEqual([ready, failed])
        expect(typesOf(false)).toEqual([ready])
    })

    test('a group with nothing for the user goes away', () => {
        expect(labelsOf(notificationGroups([gizmos(failed)], false))).toEqual([
            CORE_NOTIFICATIONS.label,
        ])
    })
})

/** Nothing sends these yet, and a switch for them would do nothing. The code that sends one adds its switch. */
const WITHOUT_SENDER = ['core.web_form.delivery_failed']

test('core gives a switch for each kind that something sends and a user can switch off', () => {
    const mutable = CORE_KINDS.filter(
        ({ type, isMutable }) => isMutable && !WITHOUT_SENDER.includes(type)
    )
    const types = CORE_NOTIFICATIONS.types.map(({ type }) => type)
    expect(types.toSorted()).toEqual([...mutable.map(({ type }) => type), SHARED_TYPE].toSorted())
    const administrators = CORE_NOTIFICATIONS.types.filter(type => type.isForAdministrators)
    expect(administrators.map(({ type }) => type)).toEqual(
        mutable.filter(({ access }) => access === 'administrators').map(({ type }) => type)
    )
})

describe('checkedNotificationTypes', () => {
    test('gives the group of a package', () => {
        expect(checkedNotificationTypes('gizmos', { label: 'Gizmos', types: [ready] })).toEqual(
            gizmos(ready)
        )
    })

    test.each([
        [
            'a type of another package',
            { label: 'Gizmos', types: [{ ...ready, type: 'cogs_ready' }] },
        ],
        ['a type of core', { label: 'Gizmos', types: [{ ...ready, type: 'automation' }] }],
        ['the same type two times', { label: 'Gizmos', types: [ready, ready] }],
        ['a type with no label', { label: 'Gizmos', types: [{ type: 'gizmos_ready' }] }],
        ['a group with no name', { label: ' ', types: [ready] }],
        ['no object', undefined],
    ])('refuses %s', (_name, value) => {
        expect(() => checkedNotificationTypes('gizmos', value)).toThrow()
    })
})
