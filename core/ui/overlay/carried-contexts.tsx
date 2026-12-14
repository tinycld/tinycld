import { type Context, type ReactNode, use } from 'react'

// On native a layer is drawn by the host at the app root, not where it is declared, so
// the declaring screen's React contexts do not reach it (OverlayPortal). A context
// registered here is read where the layer is declared and provided again around the
// layer's content in the host. Web needs none of this: its portal keeps every context.
const carried = new Set<Context<unknown>>()

/**
 * Carries `context` into every Dialog, Sheet and phone Popover drawn on native, and into
 * every overlay Drawer (gluestack's portal, on all platforms). Call it once, at module
 * scope, next to the `createContext` call.
 */
export function carryIntoOverlays<T>(context: Context<T>) {
    carried.add(context as Context<unknown>)
}

export interface CarriedValue {
    context: Context<unknown>
    value: unknown
}

/**
 * The value of each carried context at the caller. `use` (not `useContext`) may be called
 * in a loop, and the set only grows at module load, before any layer renders.
 */
export function useCarriedValues(): CarriedValue[] {
    return Array.from(carried, context => ({ context, value: use(context) }))
}

/** `children` inside a provider for each carried value, outermost first. */
export function withCarriedValues(values: CarriedValue[], children: ReactNode): ReactNode {
    // Nested, not a list: each provider wraps the next, so no element needs a key.
    let node = children
    for (const { context, value } of [...values].reverse()) {
        node = <context.Provider value={value}>{node}</context.Provider>
    }
    return node
}
