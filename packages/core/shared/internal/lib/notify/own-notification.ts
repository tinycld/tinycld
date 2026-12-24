/** What `core.notifySelf` takes: a notification of the user who calls. */
export interface OwnNotification {
    /** The package that gave the kind. */
    package: string
    type: string
    /** At most 200 characters. A longer one is cut. */
    title: string
    /** At most 1000 characters. A longer one is cut. */
    body?: string
    /** A page of the app, `/a/…` or `/p/…`. At most 1000 characters. */
    path?: string
    /** The subject. A kind with the access `record` needs it. */
    record?: { collection: string; id: string }
    /** At most 8 KiB as JSON in UTF-8. */
    details?: Record<string, string | number | boolean | null>
}

/**
 * A job writes the row. It writes none when the user switched the type off or has no access. The answer does not say
 * that.
 */
export interface OwnNotificationAnswer {
    queued: true
}
