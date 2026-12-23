import { useEffect, useRef } from 'react'

/** Runs `work` of the last render when the component goes. */
export function useOnLeave(work: () => void) {
    const latest = useRef(work)
    useEffect(() => {
        latest.current = work
    })
    useEffect(() => () => latest.current(), [])
}
