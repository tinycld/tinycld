import { useEffect, useState } from 'react'

/** False from the first render of the component, and true after `ms`. The time starts when `isStarted` is true. */
export function useIsAfter(ms: number, isStarted = true): boolean {
    const [isAfter, setIsAfter] = useState(false)
    useEffect(() => {
        if (!isStarted) return
        const timer = setTimeout(() => setIsAfter(true), ms)
        return () => clearTimeout(timer)
    }, [ms, isStarted])
    return isAfter
}
