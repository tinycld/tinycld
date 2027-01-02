// Who had the app open last, and who left it. A store, and not module values: each gate must draw again at a change, and
// the React compiler keeps the result of a function that reads a module value.

import { create } from '@tinycld/core/client/lib/store'
import { Linking, Platform } from 'react-native'

// For a load of the same tab: the memory is then empty
const KEY = 'tinycld_left_place'

// A link to a signed-in page: `tinycld://a/…` or `https://host/a/…`
const SIGNED_IN_LINK = /^[a-z][\w+.-]*:\/\/([^/]*\/)?a\//i

interface LeftPlace {
    person: string
    /**
     * Null for a sign-out in this document. Else the path of the browser at the sign-out, before a load: a link that
     * somebody opened in the tab since then has another path, and keeps it.
     */
    path: string | null
}

interface LeftPlaceState {
    lastPerson: string | null
    leftPlace: LeftPlace | null
}

// A browser that blocks site data throws at the read of `sessionStorage`. The memory still has the place then.
function tabStorage(): Storage | null {
    if (Platform.OS !== 'web') return null
    try {
        return window.sessionStorage
    } catch {
        return null
    }
}

function storedPlace(): LeftPlace | null {
    // A phone keeps no place over a start of the app: the navigation starts new then
    if (Platform.OS !== 'web') return null
    const text = tabStorage()?.getItem(KEY)
    return text ? (JSON.parse(text) as LeftPlace) : null
}

export const useLeftPlaceStore = create<LeftPlaceState>()(() => ({
    lastPerson: null,
    leftPlace: storedPlace(),
}))

let links: { remove: () => void } | null = null

function forgetLeftPlace(): void {
    if (Platform.OS === 'web') tabStorage()?.removeItem(KEY)
    links?.remove()
    links = null
}

// A link that opens the phone app after the sign-out is the place of the person who signs in next, and not of the one
// who left
function keepLinkTarget({ url }: { url: string }): void {
    if (!SIGNED_IN_LINK.test(url)) return
    forgetLeftPlace()
    useLeftPlaceStore.setState({ lastPerson: null, leftPlace: null })
}

/** `person` has the app open, and the place on the screen is theirs. */
export function takePlace(person: string): void {
    forgetLeftPlace()
    useLeftPlaceStore.setState({ lastPerson: person, leftPlace: null })
}

export function keepLeftPlace(): void {
    const { lastPerson } = useLeftPlaceStore.getState()
    if (lastPerson === null) return
    if (Platform.OS === 'web') {
        const stored = { person: lastPerson, path: location.pathname }
        tabStorage()?.setItem(KEY, JSON.stringify(stored))
    } else {
        // On the web, a link loads the page again, and the path tells
        links ??= Linking.addEventListener('url', keepLinkTarget)
    }
    useLeftPlaceStore.setState({ leftPlace: { person: lastPerson, path: null } })
}
