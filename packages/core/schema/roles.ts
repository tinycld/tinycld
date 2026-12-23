import { inList, user } from '@ferrobase/client/schema'

// A guest is a visitor of a share link, who must not see the settings of the organization.
export const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

// Only they write the settings of the organization. A value that a member saves goes in `user_preferences`.
export const isOwnerOrAdmin = () => inList(user.role, ['owner', 'admin'])
