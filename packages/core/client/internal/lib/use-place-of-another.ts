// A sign-out keeps the place: the path of the browser, and on a phone the pages of the stack. The same person comes
// back to it after an end of the session. Another person must not start there: the place can name a record, and it can
// be a page that this person cannot open.

import { useAtSignOut } from '@tinycld/core/client/internal/lib/forget-route-params'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'

// The place of a person who left, for a load of the same tab: the memory is then empty
const KEY = 'tinycld_left_place'

interface LeftPlace {
    person: string
    /** The path of the browser. Empty on a phone, which keeps no place over a start of the app. */
    path: string
}

// Module values: a gate that mounts again reads them
let lastPerson: string | null = null
let leftPlace: LeftPlace | null = null

// A browser that blocks site data throws at the read of `sessionStorage`. The memory still has the place then.
function tabStorage(): Storage | null {
    if (Platform.OS !== 'web') return null
    try {
        return window.sessionStorage
    } catch {
        return null
    }
}

function keepLeftPlace(): void {
    if (lastPerson === null) return
    leftPlace = { person: lastPerson, path: Platform.OS === 'web' ? location.pathname : '' }
    tabStorage()?.setItem(KEY, JSON.stringify(leftPlace))
}

function forgetLeftPlace(): void {
    leftPlace = null
    tabStorage()?.removeItem(KEY)
}

function isPlaceOfAnother(person: string): boolean {
    if (leftPlace !== null) return leftPlace.person !== person
    const text = tabStorage()?.getItem(KEY)
    if (!text) return false
    const stored = JSON.parse(text) as LeftPlace
    // A link that somebody opened in this tab after the sign-out has another path, and keeps it
    return stored.person !== person && stored.path === location.pathname
}

/**
 * `isElsewhere` is true while the app is open and the place on the screen is of another person, who left before. The
 * caller must then show no page, move to the landing page, and call `arrive`. `screen` is what the gate shows in place of
 * the app, or null.
 */
export function usePlaceOfAnother(screen: string | null): {
    isElsewhere: boolean
    arrive: () => void
} {
    const address = useServerAddress()
    const { user } = useAuth({ throwIfAnon: false })
    const person = screen === null && user ? `${address} ${user.id}` : null
    // State, and not the module values alone: `arrive` must draw the caller again
    const [arrived, setArrived] = useState<string | null>(null)
    const isElsewhere = person !== null && person !== arrived && isPlaceOfAnother(person)

    useEffect(() => {
        if (person === null || isElsewhere) return
        lastPerson = person
        forgetLeftPlace()
    }, [person, isElsewhere])

    useAtSignOut(screen, keepLeftPlace)

    const arrive = () => {
        lastPerson = person
        forgetLeftPlace()
        setArrived(person)
    }
    return { isElsewhere, arrive }
}
