import { useEffect, useState } from 'react'

/** False from the first render of the component, and true after `ms`. */
export function useIsAfter(ms: number): boolean {
    const [isAfter, setIsAfter] = useState(false)
    useEffect(() => {
        const timer = setTimeout(() => setIsAfter(true), ms)
        return () => clearTimeout(timer)
    }, [ms])
    return isAfter
}
