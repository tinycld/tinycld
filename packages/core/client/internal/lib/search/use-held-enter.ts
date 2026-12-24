import { useEffectEvent, useLayoutEffect, useState } from 'react'

interface HeldEnterOptions {
    /** Names the search of the typed text. */
    typedId: string
    /** A row of the typed text is there. The rows of the last text stay in view until then, and Enter opens none of them. */
    canOpen: boolean
    /**
     * The user selected the row after the last change of the text, so Enter opens it, also when it is one of the last
     * text. It ends no wait: a pointer that moves is no Enter.
     */
    isChosen: boolean
    isSearching: boolean
    open: () => void
}

/** An Enter that comes before the rows of the typed text waits for the first ones. */
export function useHeldEnter(options: HeldEnterOptions) {
    const { typedId, canOpen, isChosen, isSearching, open } = options
    const [heldFor, setHeldFor] = useState<string | null>(null)
    const openNow = useEffectEvent(open)
    useLayoutEffect(() => {
        if (heldFor === null) return
        const isOfText = heldFor === typedId
        if (isOfText && !canOpen && isSearching) return
        setHeldFor(null)
        if (isOfText && canOpen) openNow()
    }, [heldFor, typedId, canOpen, isSearching])
    return {
        enter: () => {
            if (canOpen || isChosen) open()
            else if (isSearching) setHeldFor(typedId)
        },
        /** For each other key: the user goes on. */
        forget: () => setHeldFor(null),
    }
}
