import type { NotificationTypes } from '@tinycld/core/client/lib/notify/notification-types'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** The switches of one package. */
export interface NotificationGroup extends NotificationTypes {
    package: string
}

/**
 * The types of core, and the one that the packages share. `core.notification.delivery_failed` is not here: it tells the
 * administrators that a message was lost, and nobody can switch it off.
 */
export const CORE_NOTIFICATIONS: NotificationGroup = {
    package: 'core',
    label: 'General',
    types: [
        { type: 'comment_mention', label: 'Mentions in comments' },
        { type: 'automation', label: 'Notifications from your rules' },
        {
            type: 'automation_disabled',
            label: 'Rules that stop',
            description: 'When one of your rules is turned off after repeated failures.',
        },
        {
            type: 'core.web_form.retention_failed',
            label: 'Old form submissions that stay',
            description: 'When the server cannot delete or check the old submissions of a form.',
            isForAdministrators: true,
        },
        {
            type: 'core.upgrade_result',
            label: 'Automatic updates that fail',
            description: 'When an automatic update of apps fails, or takes a change back.',
            isForAdministrators: true,
        },
        {
            type: 'core.web_form.delivery_failed',
            label: 'Form destinations that fail',
            description: 'When a form cannot give a submission to one of its destinations.',
            isForAdministrators: true,
        },
    ],
}

const typesSchema = z.object({
    label: z.string().trim().min(1),
    types: z.array(
        z.object({
            type: z.string(),
            label: z.string().trim().min(1),
            description: z.string().optional(),
            isForAdministrators: z.boolean().optional(),
        })
    ),
})

/**
 * The group of a package. The type check of a package can be skipped, so the value can have any form. A type of core or
 * of another package is refused: its switch would also stop the notifications of that one.
 */
export function checkedNotificationTypes(pkg: string, value: unknown): NotificationGroup {
    const { label, types } = typesSchema.parse(value)
    const names = types.map(({ type }) => type)
    const wrong = names.find(
        (name, index) => !name.startsWith(`${pkg}_`) || names.indexOf(name) !== index
    )
    if (wrong !== undefined) {
        throw new Error(`The type '${wrong}' does not start with '${pkg}_', or it is there twice`)
    }
    return { package: pkg, label, types }
}

/** The groups with something for the user: those of the packages, and then the one of core. */
export function notificationGroups(
    given: readonly NotificationGroup[],
    isAdmin: boolean
): NotificationGroup[] {
    return [...given, CORE_NOTIFICATIONS]
        .map(group => ({
            ...group,
            types: group.types.filter(type => isAdmin || !type.isForAdministrators),
        }))
        .filter(({ types }) => types.length > 0)
}
