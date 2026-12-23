import { type SlotEntry, type SlotTypes, slot } from 'ferrobase:packages'
import { type ComponentType, lazy, Suspense } from 'react'

/** What a package gives to a slot of a sidebar: a part made of the components in `components/sidebar-primitives`. */
export type SidebarContribution = ComponentType

/** The slots whose entries are parts of a sidebar: those of core, and those that a peer declares with this type. */
export type SidebarSlotName = {
    [Name in keyof SlotTypes]: SlotTypes[Name] extends SidebarContribution ? Name : never
}[keyof SlotTypes]

type Entry = SlotEntry<SidebarContribution>

// `lazy` in a render would make another component each time, which loads and mounts again
const components = new WeakMap<Entry, SidebarContribution>()

function componentOf(entry: Entry): SidebarContribution {
    const known = components.get(entry)
    if (known) return known
    const made = lazy(entry.load)
    components.set(entry, made)
    return made
}

/** The place in a sidebar where other packages add their parts. It draws nothing when no package gives one. */
export function SidebarSlot({ name }: { name: SidebarSlotName }) {
    const entries: readonly Entry[] = slot(name)
    return entries.map((entry, index) => {
        const Contribution = componentOf(entry)
        return (
            <Suspense key={`${entry.package}-${index}`} fallback={null}>
                <Contribution />
            </Suspense>
        )
    })
}
