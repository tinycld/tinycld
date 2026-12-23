import { inList, user } from '@ferrobase/client/schema'

// A guest is a visitor of a share link, who must not see the settings and the people of the organization.
export const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
