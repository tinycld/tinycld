import { describe, expect, it } from 'vitest'
import { isNotificationTypeEnabled, notificationGroups } from '../notification-groups'

const fixed = [{ label: 'General', types: [{ type: 'org_invite', label: 'Organization invites' }] }]

describe('notificationGroups', () => {
    it('adds one group per package that declares types, headed by its nav label', () => {
        const groups = notificationGroups(
            [
                {
                    name: 'Gizmos',
                    nav: { label: 'Gizmo Box' },
                    notificationTypes: [{ type: 'gizmo_done', label: 'Gizmos finished' }],
                },
                { name: 'Widgets' },
                {
                    name: 'Doodads',
                    notificationTypes: [{ type: 'doodad_due', label: 'Doodads due' }],
                },
            ],
            fixed
        )
        expect(groups.map(g => g.label)).toEqual(['Gizmo Box', 'Doodads', 'General'])
        expect(groups[0].types).toEqual([{ type: 'gizmo_done', label: 'Gizmos finished' }])
    })
})

describe('isNotificationTypeEnabled', () => {
    it('is on unless the user turned it off', () => {
        expect(isNotificationTypeEnabled({}, 'gizmo_done')).toBe(true)
        expect(isNotificationTypeEnabled({ gizmo_done: true }, 'gizmo_done')).toBe(true)
        expect(isNotificationTypeEnabled({ gizmo_done: false }, 'gizmo_done')).toBe(false)
    })
})
