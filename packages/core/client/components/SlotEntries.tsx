import { type SlotEntry, type SlotTypes, slot } from 'ferrobase:packages'
import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { log } from '@tinycld/core/client/lib/logger'
import { Component, type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'

/** The props of a component, and `never` for another type. */
type PropsOf<Part> = Part extends ComponentType<infer Props extends object> ? Props : never

/** The slots whose entries are components. */
export type ComponentSlotName = {
    [Name in keyof SlotTypes]: [PropsOf<SlotTypes[Name]>] extends [never] ? never : Name
}[keyof SlotTypes]

/** When `Name` is one of some slots, the props that fit each of them. */
type PropsFor<Name extends ComponentSlotName> = (
    Name extends unknown
        ? (props: PropsOf<SlotTypes[Name]>) => void
        : never
) extends (props: infer All extends object) => void
    ? All
    : never

/** `props` is necessary when the type of the slot has a necessary prop. */
type SlotEntriesProps<Name extends ComponentSlotName> = {
    name: Name
} & (object extends PropsFor<Name> ? { props?: PropsFor<Name> } : { props: PropsFor<Name> })

type AnyComponent = ComponentType<object>
type Entry = SlotEntry<AnyComponent>

const nameOf = (entry: Entry) => entry.package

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
    /** Drawn in place of an entry that failed. Without it, nothing is. */
    fallback?: ReactNode
}

/**
 * Draws `fallback`, or nothing, in the place of an entry that does not load or that throws, and reports it, so that the
 * page of the owner stays. For an owner that places its entries itself, such as tabs. The others use `SlotEntries`.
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
        return this.state.hasFailed ? (this.props.fallback ?? null) : this.props.children
    }
}

interface EntryViewProps<Props extends object> {
    entry: SlotEntry<ComponentType<Props>>
    props?: Props
    /** Drawn while the entry loads, and in place of one that failed. */
    fallback?: ReactNode
}

/** One entry of a slot of components, for an owner that picks it itself. */
export function SlotEntryView<Props extends object>({
    entry,
    props,
    fallback = null,
}: EntryViewProps<Props>) {
    // Kept for this mount: a failure in another place where the same entry shows must not mount this one again.
    // The cast drops the type of the props, which the type of this function compared with the entry.
    const [Entry] = useState(() => componentOf(entry as unknown as Entry))
    return (
        <SlotEntryBoundary entry={entry} fallback={fallback}>
            <Suspense fallback={fallback}>
                <Entry {...props} />
            </Suspense>
        </SlotEntryBoundary>
    )
}

/**
 * Draws each entry of a slot whose entries are components, and gives `props` to each. An entry that fails is reported and
 * draws nothing, and the others stay. An entry of a closed package, such as a hidden app, does not mount. It draws nothing
 * when no package gives an entry.
 */
export function SlotEntries<Name extends ComponentSlotName>({
    name,
    props,
}: SlotEntriesProps<Name>) {
    // The type of the slot was compared with `props` above, and with each entry in `ferrobase-slots.ts`
    const all = slot<string>(name) as readonly Entry[]
    const entries = useOpenPackages(all, nameOf)
    return entries.map(entry => (
        <SlotEntryView
            // With the slot, because `SlotEntryView` keeps the component of its entry when `name` changes. The place in the
            // full list does not change when an app is hidden, so the others do not mount again.
            key={`${entry.slot}-${entry.package}-${all.indexOf(entry)}`}
            entry={entry}
            props={props}
        />
    ))
}
