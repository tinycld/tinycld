import { keepLink, linkInUrl } from '@tinycld/core/lib/link-token'
import { Linking } from 'react-native'

/** Keeps the token of an app link, and gives the link without it. Another link stays as it is. */
function takeToken(url: string): string {
    const found = linkInUrl(url)
    if (found === null) return url
    keepLink(found.link)
    return found.urlWithoutToken
}

/**
 * Takes the token of an invite, a reset or a setup link out of each link that opens the app. One reads the links with
 * `Linking` and puts them in its navigation state, so `Linking` itself gives them without the token. The root layout
 * calls it at module scope, before One reads the first link.
 */
export function acceptLinkToken(): void {
    const readInitial = Linking.getInitialURL.bind(Linking)
    let initial: Promise<string | null> | undefined
    // One reading: a second one would bring back a token that the server took already
    Linking.getInitialURL = () => {
        initial ??= readInitial().then(url => (url ? takeToken(url) : null))
        return initial
    }

    const listen = Linking.addEventListener.bind(Linking)
    Linking.addEventListener = (type, listener) =>
        listen(type, event => listener({ ...event, url: takeToken(event.url) }))
}
