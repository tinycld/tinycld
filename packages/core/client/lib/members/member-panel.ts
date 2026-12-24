/**
 * The slot of the drawer of a member in Settings → Members, below the groups. A package adds a part about that person, with
 * a heading of its own. Only an owner or an admin sees the drawer. The drawer does not draw the slot yet (G32).
 */
export const MEMBER_DRAWER_SLOT = 'core.memberDrawer'

export interface MemberDrawerPanelProps {
    userId: string
}
