/**
 * The slot `core.groupMemberRemoval`: a part of the dialog that confirms the removal of a person from a group, or the
 * delete of a group. It tells what the person or the members lose, and draws nothing when they lose nothing.
 */
import type { ComponentType } from 'react'

export interface GroupMemberRemovalNoticeProps {
    groupId: string
    /** Null: the whole group is deleted. */
    userId: string | null
}

export type GroupMemberRemovalNotice = ComponentType<GroupMemberRemovalNoticeProps>
