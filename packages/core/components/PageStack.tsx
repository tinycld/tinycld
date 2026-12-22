import { Slot } from 'one'

/**
 * The pages below a layout: the last thing that a `_layout.tsx` renders. On native it is a stack, so the back gesture of
 * iOS works and the page below keeps its state. On web the browser has the history, and only one page is there.
 */
export function PageStack() {
    return <Slot />
}
