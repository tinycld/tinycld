import type { PackageNotifyEvents } from '@tinycld/core/client/lib/notify/registry'

declare module '@tinycld/core/client/lib/notify/events' {
    interface NotificationEvents {
        'notestub.pinged': Record<string, never>
        'notestub.ready': { note: string }
    }
}

export default {
    'notestub.pinged': { channels: ['toast'], variant: 'info' },
    'notestub.ready': { channels: ['toast', 'bell'], variant: 'success', type: 'notestub_ready' },
} satisfies PackageNotifyEvents
