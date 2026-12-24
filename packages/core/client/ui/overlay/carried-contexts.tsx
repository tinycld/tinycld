import { type ComponentType, type Context, type ReactNode, use } from 'react'

type Provide<T> = ComponentType<{ value: T; children?: ReactNode }>

// On native a layer is drawn by the host at the app root, not where it is declared, so
// the declaring screen's React contexts do not reach it (OverlayPortal). A context
// registered here is read where the layer is declared and provided again around the
// layer's content in the host. Web needs none of this: its portal keeps every context.
const carried = new Map<Context<unknown>, Provide<unknown>>()

/**
 * Carries `context` into every Dialog, Sheet and phone Popover drawn on native, into every
 * other Popover and Menu on Android, and into every overlay Drawer (gluestack's portal, on all
 * platforms). Call it once, at module scope, next to the `createContext` call.
 *
 * `provide` renders the provider in the layer; the default is the one of `context`. A provider
 * that sets more contexts from the same value gives its own.
 */
export function carryIntoOverlays<T>(
    context: Context<T>,
    provide: Provide<T> = context.Provider as Provide<T>
) {
    carried.set(context as Context<unknown>, provide as Provide<unknown>)
}

export interface CarriedValue {
    provide: Provide<unknown>
    value: unknown
}

/**
 * The value of each carried context at the caller. `use` (not `useContext`) may be called
 * in a loop, and the map only grows at module load, before any layer renders.
 */
export function useCarriedValues(): CarriedValue[] {
    return Array.from(carried, ([context, provide]) => ({ provide, value: use(context) }))
}

/** `children` inside a provider for each carried value, outermost first. */
export function withCarriedValues(values: CarriedValue[], children: ReactNode): ReactNode {
    // Nested, not a list: each provider wraps the next, so no element needs a key.
    let node = children
    for (const { provide: Provide, value } of [...values].reverse()) {
        node = <Provide value={value}>{node}</Provide>
    }
    return node
}
