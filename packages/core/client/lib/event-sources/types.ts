export interface EventSourceRange {
    start: Date
    end: Date
}

/** One read-only item that a source gives to the event grid of a host. */
export interface EventSourceItem {
    /** Unique in its source, for example the id of the record. */
    id: string
    title: string
    /** ISO date and time. For an `allDay` item: local midnight of the day. */
    start: string
    /** ISO date and time. For an `allDay` item: local end of the day. */
    end: string
    allDay: boolean
    /** The page that a press opens. Make it from `packageHref`. */
    href: string
}

/**
 * What the `load` of a source gives.
 *
 * The host mounts one component for each source, and that component calls the hook on each render. So the rules of
 * hooks apply, and a live query is the usual content. The host does not move or change an item. The module must work
 * when the host is not installed.
 */
export interface EventSourceModule {
    useEventSource: (range: EventSourceRange) => {
        items: EventSourceItem[]
        isLoading: boolean
    }
}

/** A source of items for the package `target`. */
export interface EventSource {
    target: string
    /** Unique for this package and this `target`. */
    id: string
    label: string
    color?: string
    /** A lower number comes first. */
    position: number
    load: () => Promise<EventSourceModule>
}

/**
 * The sources of a package: the default export of a small module, which the manifest gives to the slot
 * `core.eventSources`.
 */
export type EventSources = EventSource[]

/** A source in the list of its host. */
export interface RegisteredEventSource {
    /** `<package>/<id>`: two packages can use one id. */
    key: string
    /** The package that gives the source. */
    package: string
    id: string
    label: string
    color?: string
    position: number
}
