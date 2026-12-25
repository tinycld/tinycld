/** The events of core. They are not in the open map, so that core gives a policy for each of these and for no other one. */
export interface CoreNotificationEvents {
    'mutation.error': { operation: string; error: string }
}

/**
 * Each event that `notify.emit` takes, with its data. The name is `<package>.<what happened>`.
 *
 * It is an interface, so that a package can add its events, beside their policy:
 *
 *     declare module '@tinycld/core/client/lib/notify/events' {
 *         interface NotificationEvents {
 *             'widgets.order_sent': { number: string }
 *         }
 *     }
 */
export interface NotificationEvents extends CoreNotificationEvents {}

export type NotifyEventName = keyof NotificationEvents
