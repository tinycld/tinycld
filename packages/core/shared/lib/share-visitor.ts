// What a signed-in person is for the target of a share link. The server decides it (`server/sharing/visitor`), and the
// page of the link reads it (`client/lib/share-visitor`).

/**
 * `member`: has an own right on the target, and goes to the app. `guest`: has an own right, and stays on the page of the
 * link with it. `visitor`: has no own right, so the page is the page of the link.
 */
export type ShareVisitorKind = 'member' | 'guest' | 'visitor'

/** The answer of a package for one signed-in person and one link. */
export interface ShareVisitorAnswer {
    kind: ShareVisitorKind
    /** The own role of the person on the target, without the link. Null with no own right. */
    role: string | null
    /** The page of the target in the app, for a `member`. */
    href: string | null
}
