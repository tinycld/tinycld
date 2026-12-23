import { log } from '@tinycld/core/client/lib/logger'
import { Linking } from 'react-native'
import { navigationOf } from './link-policy'

async function openOutside(url: string) {
    try {
        await Linking.openURL(url)
    } catch {
        // The device can have no app for the address. The error has the address in it, and that is a text of the user.
        log.warn('core.editor.webview', 'a link did not open')
    }
}

/** Opens the address outside the app when the policy permits it. True when the web view may load it itself. */
export function followLink(url: string): boolean {
    const navigation = navigationOf(url)
    if (navigation === 'open') void openOutside(url)
    return navigation === 'stay'
}
