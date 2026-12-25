/** A notification that the app itself shows, on this device. */
export interface LocalNotification {
    title: string
    body?: string
    /** The page that a press opens, as in the notification of the server: `/a/<package>/…`. */
    path?: string
}

export interface PlannedNotification extends LocalNotification {
    triggerAt: Date
    /** A second plan with the same identifier takes the place of the first one. */
    identifier?: string
}
