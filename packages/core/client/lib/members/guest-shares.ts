/**
 * The slot `core.guestShares`: `true` from a package whose server code gives `ofShares` to `guardPackageWrites`. The app
 * then opens it for a guest with no row of `core/org_pkg_access`, who can use there what people shared with them.
 */
export type GuestShares = true
