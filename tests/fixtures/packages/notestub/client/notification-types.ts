import type { NotificationTypes } from '@tinycld/core/client/lib/notify/notification-types'

const types: NotificationTypes = {
    label: 'Note Stub',
    types: [
        {
            type: 'notestub_ready',
            label: 'Notes that are ready',
            description: 'When you ask for a note, and it is there.',
        },
        { type: 'notestub_failed', label: 'Notes that fail', isForAdministrators: true },
    ],
}
export default types
