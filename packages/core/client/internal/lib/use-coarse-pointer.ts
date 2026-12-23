import { useSyncExternalStore } from 'react'

const query = () => window.matchMedia('(pointer: coarse)')

function subscribe(onChange: () => void) {
    const pointer = query()
    pointer.addEventListener('change', onChange)
    return () => pointer.removeEventListener('change', onChange)
}

/**
 * True when the main pointer of the device is a finger, at each width of the window. A laptop with a touch screen has a
 * fine one. It changes when a person attaches a mouse to a tablet.
 */
export function useCoarsePointer(): boolean {
    return useSyncExternalStore(subscribe, () => query().matches)
}
