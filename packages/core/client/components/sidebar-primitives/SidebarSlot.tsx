import type { SlotTypes } from 'ferrobase:packages'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import type { ComponentType } from 'react'

/** What a package gives to a slot of a sidebar: a part made of the components in `components/sidebar-primitives`. */
export type SidebarContribution = ComponentType

/** The slots whose entries are parts of a sidebar: those of core, and those that a peer declares with this type. */
export type SidebarSlotName = {
    [Name in keyof SlotTypes]: SlotTypes[Name] extends SidebarContribution ? Name : never
}[keyof SlotTypes]

/** The place in a sidebar where other packages add their parts. It draws nothing when no package gives one. */
export function SidebarSlot({ name }: { name: SidebarSlotName }) {
    return <SlotEntries name={name} />
}
