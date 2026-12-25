/** One switch in Settings → Notifications. */
export interface NotificationTypeInfo {
    /** The type of a kind of the package, `<package>_<word>`. Leave out a kind with `isMutable: false`. */
    type: string
    label: string
    description?: string
    /** Only the owner and the admins see the switch. For a kind with the access `administrators`. */
    isForAdministrators?: boolean
}

/**
 * The types of the notifications that a package sends: the default export of a small module, which the manifest gives to
 * the slot `core.notificationTypes`.
 */
export interface NotificationTypes {
    /** The name of the group of the switches. */
    label: string
    types: readonly NotificationTypeInfo[]
}
