/**
 * The slot `core.memberDrawer`: a part of the drawer of a member in Settings → Members, below the groups. It has a heading
 * of its own. Only an owner or an admin sees the drawer.
 */
import type { ComponentType } from 'react'

export interface MemberDrawerPanelProps {
    userId: string
}

export type MemberDrawerPanel = ComponentType<MemberDrawerPanelProps>
