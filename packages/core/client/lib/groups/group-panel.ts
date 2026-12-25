/**
 * The slot `core.groupDrawer`: a part of the drawer of a group in Settings → Groups, below the members. It has a heading of
 * its own. Only an owner or an admin sees the drawer.
 */
import type { ComponentType } from 'react'

export interface GroupDrawerPanelProps {
    groupId: string
}

export type GroupDrawerPanel = ComponentType<GroupDrawerPanelProps>
