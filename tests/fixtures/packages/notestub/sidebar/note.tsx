import { SidebarItem } from '@tinycld/core/client/components/sidebar-primitives'

/** For the sidebar of another package. A spec that looks for no entry of a closed package waits for this one. */
export default function NoteItem() {
    return <SidebarItem label="Write a note" testID="notestub-slot-item" />
}
