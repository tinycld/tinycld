import { useFocusEffect } from 'one'
import { useRef, useState } from 'react'

/**
 * A secret that the server gives one time. It is only in this state, and it goes away when the user leaves the page: on
 * native the page stays mounted below the next one. An answer that comes after that is dropped.
 */
export function useShownSecret<Secret>() {
    const [secret, setSecret] = useState<Secret | null>(null)
    const isInFront = useRef(false)
    useFocusEffect(() => {
        isInFront.current = true
        return () => {
            isInFront.current = false
            setSecret(null)
        }
    }, [])
    return {
        secret,
        /** False when the user left the page, so nothing shows. */
        show: (next: Secret): boolean => {
            if (isInFront.current) setSecret(() => next)
            return isInFront.current
        },
        hide: () => setSecret(null),
    }
}
