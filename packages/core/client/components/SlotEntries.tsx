import { type SlotEntry, type SlotTypes, slot } from 'ferrobase:packages'
import { log } from '@tinycld/core/client/lib/logger'
import { Component, type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'

/** The props of a component, and `never` for another type. */
type PropsOf<Part> = Part extends ComponentType<infer Props extends object> ? Props : never

/** The slots whose entries are components. */
export type ComponentSlotName = {
    [Name in keyof SlotTypes]: [PropsOf<SlotTypes[Name]>] extends [never] ? never : Name
}[keyof SlotTypes]

/** `props` is necessary when the type of the slot has a necessary prop. */
type SlotEntriesProps<Name extends ComponentSlotName> = {
    name: Name
} & (object extends PropsOf<SlotTypes[Name]>
    ? { props?: PropsOf<SlotTypes[Name]> }
    : { props: PropsOf<SlotTypes[Name]> })

type AnyComponent = ComponentType<object>
type Entry = SlotEntry<AnyComponent>

// `lazy` in a render would make another component each time, which loads and mounts again
const components = new WeakMap<SlotEntry<unknown>, AnyComponent>()

function componentOf(entry: Entry): AnyComponent {
    const known = components.get(entry)
    if (known) return known
    const made = lazy(entry.load)
    components.set(entry, made)
    return made
}

interface BoundaryProps {
    entry: SlotEntry<unknown>
    children: ReactNode
}

/**
 * Draws nothing in the place of an entry that does not load or that throws, and reports it, so that the page of the owner
 * stays. For an owner that places its entries itself, such as tabs. The others use `SlotEntries`.
 */
export class SlotEntryBoundary extends Component<BoundaryProps, { hasFailed: boolean }> {
    state = { hasFailed: false }

    static getDerivedStateFromError() {
        return { hasFailed: true }
    }

    componentDidCatch(error: unknown): void {
        const { entry } = this.props
        // `lazy` keeps a failed load forever. The next mount must load the entry again.
        components.delete(entry)
        log.error('core.slot', error, { slot: entry.slot, package: entry.package })
    }

    render() {
        return this.state.hasFailed ? null : this.props.children
    }
}

function EntryView({ entry, props }: { entry: Entry; props?: object }) {
    // Kept for this mount: a failure in another place where the same entry shows must not mount this one again
    const [Entry] = useState(() => componentOf(entry))
    return (
        <SlotEntryBoundary entry={entry}>
            <Suspense fallback={null}>
                <Entry {...props} />
            </Suspense>
        </SlotEntryBoundary>
    )
}

/**
 * Draws each entry of a slot whose entries are components, and gives `props` to each. An entry that fails is reported and
 * draws nothing, and the others stay. It draws nothing when no package gives an entry.
 */
export function SlotEntries<Name extends ComponentSlotName>({
    name,
    props,
}: SlotEntriesProps<Name>) {
    // The type of the slot was compared with `props` above, and with each entry in `ferrobase-slots.ts`
    const entries = slot<string>(name) as readonly Entry[]
    return entries.map((entry, index) => (
        <EntryView key={`${entry.package}-${index}`} entry={entry} props={props} />
    ))
}
