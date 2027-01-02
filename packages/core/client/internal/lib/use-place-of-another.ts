// A sign-out keeps the place: the path of the browser, and on a phone the pages of the stack. The same person comes
// back to it after an end of the session. Another person must not start there: the place can name a record, and it can
// be a page that this person cannot open.

import { useAtSignOut } from '@tinycld/core/client/internal/lib/forget-route-params'
import {
    keepLeftPlace,
    takePlace,
    useLeftPlaceStore,
} from '@tinycld/core/client/internal/lib/stores/left-place-store'
import { useEffect } from 'react'
import { Platform } from 'react-native'

// Another tab can give this one a new person with no sign-in form between. A switch to another server keeps the place.
function followsAnother(person: string, lastPerson: string | null): boolean {
    const server = person.slice(0, person.indexOf(' ') + 1)
    return lastPerson !== null && lastPerson !== person && lastPerson.startsWith(server)
}

// A place that a load read back counts only at its own path. A phone has no such place.
const isAt = (path: string) => Platform.OS === 'web' && path === location.pathname

/**
 * `isElsewhere` is true while the app is open and the place on the screen is of another person. The caller must then
 * show no page, move to the landing page, and call `arrive`. `screen` is what the gate shows in place of the app, or
 * null. `person` is the address of the server and the id of the user, with a space between, or null with no user.
 */
export function usePlaceOfAnother(
    screen: string | null,
    person: string | null
): {
    isElsewhere: boolean
    arrive: () => void
} {
    const lastPerson = useLeftPlaceStore(state => state.lastPerson)
    const leftPlace = useLeftPlaceStore(state => state.leftPlace)
    const open = screen === null ? person : null
    const isLeftByAnother =
        open !== null &&
        leftPlace !== null &&
        leftPlace.person !== open &&
        (leftPlace.path === null || isAt(leftPlace.path))
    const isElsewhere = open !== null && (isLeftByAnother || followsAnother(open, lastPerson))

    useEffect(() => {
        if (open !== null && !isElsewhere) takePlace(open)
    }, [open, isElsewhere])

    useAtSignOut(screen, keepLeftPlace)

    const arrive = () => {
        if (open !== null) takePlace(open)
    }
    return { isElsewhere, arrive }
}
